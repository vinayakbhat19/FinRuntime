import json
import logging
from contextlib import asynccontextmanager
from time import monotonic, perf_counter
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from .api import directory, router
from .auth import MCP_SCOPES, IdentityVerifier, Settings
from .browser_auth import BrowserAuth
from .browser_auth import router as browser_router
from .contracts import ErrorResponse, Health
from .db import Database
from .errors import Problem
from .mcp_adapter import create_mcp
from .runtime import Runtime

logger = logging.getLogger("uvicorn.error")
MAX_REST_BODY = 16384


def error(state, status, code, message, path=None, headers=None):
    return JSONResponse(
        ErrorResponse(
            code=code,
            message=message,
            field_path=path,
            correlation_id=state.correlation_id,
        ).model_dump(mode="json"),
        status_code=status,
        headers=headers,
    )


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    database = Database(settings.database_url)
    verifier = IdentityVerifier(settings)
    runtime = Runtime(database, settings.proposal_ttl_minutes, settings.connector_client_ids)
    mcp = create_mcp(settings, verifier, runtime) if settings.enable_mcp else None
    transport = mcp.streamable_http_app() if mcp else None
    requests = RequestLimits()

    @asynccontextmanager
    async def lifespan(_app):
        try:
            if settings.public_url.startswith("https://"):
                try:
                    ready = settings.auth_configured and await run_in_threadpool(database.ready)
                except SQLAlchemyError:
                    ready = False
                if not ready:
                    raise RuntimeError(
                        "HTTPS startup requires configured identity and a migrated, restricted database login"
                    )
            if mcp:
                async with mcp.session_manager.run():
                    yield
            else:
                yield
        finally:
            if database.engine:
                database.engine.dispose()

    app = FastAPI(
        title="FinRuntime",
        version="0.1.0",
        lifespan=lifespan,
        docs_url=None,
        redoc_url=None,
    )
    app.state.browser = BrowserAuth(settings, database, verifier)
    app.state.runtime = runtime
    app.state.verifier = verifier
    app.add_middleware(
        TrustedHostMiddleware, allowed_hosts=[urlsplit(settings.public_url).hostname]
    )

    app.add_middleware(RestBodyLimit)

    @app.middleware("http")
    async def request_metadata(request: Request, call_next):
        request.state.correlation_id = uuid4()
        start = perf_counter()
        peer = request.client.host if request.client else ""
        limit_until = requests.retry_after(peer, request.url.path)
        if limit_until:
            response = error(
                request.state,
                429,
                "rate_limited",
                "Too many requests. Try again shortly.",
                headers={"Retry-After": str(limit_until)},
            )
        else:
            response = await call_next(request)
        response.headers["X-Correlation-ID"] = str(request.state.correlation_id)
        response.headers["Cache-Control"] = "no-store"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        if settings.public_url.startswith("https://"):
            response.headers["Strict-Transport-Security"] = "max-age=31536000"
        route = request.scope.get("route")
        logger.info(
            json.dumps(
                {
                    "correlation_id": str(request.state.correlation_id),
                    "method": request.method,
                    "route": getattr(route, "path", None),
                    "status": response.status_code,
                    "duration_ms": round((perf_counter() - start) * 1000, 2),
                }
            )
        )
        return response

    @app.exception_handler(Problem)
    async def problem_response(request: Request, exc: Problem):
        return error(
            request.state,
            exc.status,
            exc.code,
            exc.message,
            exc.field_path,
            headers={"WWW-Authenticate": "Bearer"} if exc.status == 401 else None,
        )

    @app.exception_handler(RequestValidationError)
    async def validation_response(request: Request, exc: RequestValidationError):
        first = exc.errors()[0]
        path = ".".join(str(part) for part in first["loc"])
        return error(request.state, 422, "invalid_request", "Request validation failed", path)

    @app.exception_handler(HTTPException)
    async def http_response(request: Request, exc: HTTPException):
        return error(
            request.state,
            exc.status_code,
            "http_error",
            str(exc.detail),
            headers=exc.headers,
        )

    @app.exception_handler(SQLAlchemyError)
    async def database_response(request: Request, exc: SQLAlchemyError):
        return error(request.state, 503, "database_unavailable", "Database is unavailable")

    @app.get("/healthz")
    def liveness() -> Health:
        return Health(status="ok")

    @app.get("/readyz", responses={503: {"model": ErrorResponse}})
    def readiness() -> Health:
        if not settings.auth_configured or not database.ready():
            raise Problem(503, "not_ready", "Identity or storage is unavailable")
        return Health(status="ready")

    app.include_router(browser_router)
    app.include_router(directory)
    app.include_router(router)
    if transport:

        @app.get("/.well-known/oauth-protected-resource/mcp", include_in_schema=False)
        def resource_metadata():
            return {
                "resource": settings.mcp_resource,
                "authorization_servers": [settings.issuer],
                "scopes_supported": sorted(MCP_SCOPES),
                "bearer_methods_supported": ["header"],
            }

        app.mount("/", transport)
    return app


class RequestLimits:
    def __init__(self):
        self.window = -1
        self.counts: dict[tuple[str, bool], int] = {}
        self.total = 0

    def retry_after(self, peer: str, path: str) -> int | None:
        if path == "/mcp" or path.startswith("/api/"):
            seconds = int(monotonic())
            window, elapsed = divmod(seconds, 60)
            if self.window != window:
                self.counts.clear()
                self.total = 0
                self.window = window
            auth = path.startswith("/api/v1/auth/") and path != "/api/v1/auth/session"
            key = (peer, auth)
            count = self.counts.get(key, 0)
            if count >= (30 if auth else 300) or self.total >= 5000:
                return 60 - elapsed
            self.counts[key] = count + 1
            self.total += 1
        return None


class RestBodyLimit:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if (
            scope["type"] != "http"
            or scope["method"] != "POST"
            or not scope["path"].startswith("/api/")
        ):
            await self.app(scope, receive, send)
            return
        body = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            chunk = message.get("body", b"")
            if len(body) + len(chunk) > MAX_REST_BODY:
                response = error(
                    Request(scope).state, 413, "body_too_large", "Request exceeds 16 KiB"
                )
                await response(scope, receive, send)
                return
            body.extend(chunk)
            if not message.get("more_body"):
                break

        received = False

        async def replay():
            nonlocal received
            if received:
                return await receive()
            received = True
            return {"type": "http.request", "body": bytes(body), "more_body": False}

        await self.app(scope, replay, send)


app = create_app()
