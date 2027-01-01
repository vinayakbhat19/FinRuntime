import json
from base64 import urlsafe_b64encode
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from secrets import token_urlsafe
from typing import Annotated
from urllib.parse import urlencode
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from fastapi import APIRouter, Query, Request, Response
from starlette.responses import RedirectResponse

from .auth import WEB_SCOPE, Identity
from .contracts import BrowserSession, ErrorResponse, Page, Workspace, WorkspaceCreate
from .db import query, set_context
from .errors import Problem
from .financial import seed_synthetic

router = APIRouter(
    prefix="/api/v1", responses={n: {"model": ErrorResponse} for n in (401, 403, 422, 503)}
)
CALLBACK = "/api/v1/auth/callback"
AUTH_TRANSACTION_TTL = 300


def digest(value: str) -> str:
    return sha256(value.encode("utf-8")).hexdigest()


class BrowserAuth:
    def __init__(self, settings, database, verifier):
        self.settings = settings
        self.database = database
        self.verifier = verifier
        self.secure = settings.public_url.startswith("https://")
        self.session_name = "__Host-finruntime" if self.secure else "finruntime_local"
        self.flow_name = "__Host-finruntime-oidc" if self.secure else "finruntime_oidc_local"

    def cookie(self, response, name, value, age):
        response.set_cookie(
            name,
            value,
            max_age=age,
            path="/",
            httponly=True,
            secure=self.secure,
            samesite="lax",
        )

    def csrf(self, request):
        if request.headers.get("origin") != self.settings.public_url:
            raise Problem(403, "origin_denied", "This action requires the application origin")

    def start(self):
        if not self.settings.browser_login:
            raise Problem(503, "login_unavailable", "Browser sign-in is unavailable")
        state, browser, verifier, nonce = (token_urlsafe(32) for _ in range(4))
        state_hash = digest(state)
        with self.database.transaction() as db:
            set_context(db, "oidc_state", state_hash)
            query(
                db,
                """
                INSERT INTO oidc_requests (state_hash,browser_hash,verifier,nonce,expires_at)
                VALUES (:state,:browser,:verifier,:nonce,:expiry)
            """,
                state=state_hash,
                browser=digest(browser),
                verifier=verifier,
                nonce=nonce,
                expiry=datetime.now(UTC) + timedelta(seconds=AUTH_TRANSACTION_TTL),
            )
        challenge = (
            urlsafe_b64encode(sha256(verifier.encode("ascii")).digest())
            .rstrip(b"=")
            .decode("ascii")
        )
        response = RedirectResponse(
            self.settings.oidc_authorization_url
            + "?"
            + urlencode(
                {
                    "response_type": "code",
                    "client_id": self.settings.web_client_id,
                    "scope": "openid",
                    "redirect_uri": self.settings.public_url + CALLBACK,
                    "state": state,
                    "nonce": nonce,
                    "code_challenge": challenge,
                    "code_challenge_method": "S256",
                }
            ),
            status_code=303,
        )
        self.cookie(response, self.flow_name, browser, AUTH_TRANSACTION_TTL)
        return response

    def exchange(self, code, verifier):
        try:
            with (
                httpx.Client(timeout=5, follow_redirects=False, trust_env=False) as client,
                client.stream(
                    "POST",
                    self.settings.oidc_token_url,
                    auth=(
                        self.settings.web_client_id,
                        self.settings.oidc_client_secret.get_secret_value(),
                    ),
                    data={
                        "grant_type": "authorization_code",
                        "code": code,
                        "redirect_uri": self.settings.public_url + CALLBACK,
                        "code_verifier": verifier,
                    },
                ) as response,
            ):
                response.raise_for_status()
                body = bytearray()
                for chunk in response.iter_bytes(chunk_size=4096):
                    if len(body) + len(chunk) > 32768:
                        raise ValueError("Oversized token response")
                    body.extend(chunk)
            return json.loads(body)["id_token"]
        except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
            raise Problem(401, "login_failed", "Identity could not be verified") from exc

    def finish(self, request, state, code):
        if not self.settings.browser_login:
            raise Problem(503, "login_unavailable", "Browser sign-in is unavailable")
        browser = request.cookies.get(self.flow_name, "")
        if len(browser) != 43 or not state or not code:
            raise Problem(401, "login_failed", "The sign-in request expired or was invalid")
        state_hash = digest(state)
        with self.database.transaction() as db:
            set_context(db, "oidc_state", state_hash)
            attempt = (
                query(
                    db,
                    """
                DELETE FROM oidc_requests WHERE state_hash = :state AND browser_hash = :browser
                AND expires_at > clock_timestamp() RETURNING verifier, nonce
            """,
                    state=state_hash,
                    browser=digest(browser),
                )
                .mappings()
                .first()
            )
        if not attempt:
            raise Problem(401, "login_failed", "The sign-in request expired or was invalid")
        claims = self.verifier.verify_login(
            self.exchange(code, attempt["verifier"]), attempt["nonce"]
        )
        expiry = min(
            datetime.fromtimestamp(claims["exp"], UTC),
            datetime.now(UTC) + timedelta(minutes=self.settings.session_ttl_minutes),
        )
        if expiry <= datetime.now(UTC):
            raise Problem(401, "login_failed", "Identity could not be verified")
        session = token_urlsafe(32)
        with self.database.transaction() as db:
            if self.settings.enable_signup:
                query(
                    db,
                    """
                    INSERT INTO users (id, idp_issuer, idp_subject) VALUES (:id, :issuer, :subject)
                    ON CONFLICT (idp_issuer, idp_subject) DO NOTHING
                """,
                    id=uuid4(),
                    issuer=claims["iss"],
                    subject=claims["sub"],
                )
            user_id = query(
                db,
                """
                SELECT id FROM users WHERE idp_issuer = :issuer AND idp_subject = :subject AND active
            """,
                issuer=claims["iss"],
                subject=claims["sub"],
            ).scalar_one_or_none()
            if not user_id:
                raise Problem(403, "account_unavailable", "This identity is not provisioned")
            self._remove(db, request.cookies.get(self.session_name, ""))
            session_hash = digest(session)
            set_context(db, "session_hash", session_hash)
            query(
                db,
                """
                INSERT INTO browser_sessions (token_hash,user_id,expires_at)
                VALUES (:token,:user,:expiry)
            """,
                token=session_hash,
                user=user_id,
                expiry=expiry,
            )
        response = RedirectResponse("/onboarding", status_code=303)
        self.cookie(
            response, self.session_name, session, int((expiry - datetime.now(UTC)).total_seconds())
        )
        self.cookie(response, self.flow_name, "", 0)
        return response

    def identity(self, request):
        if not self.settings.browser_login:
            raise Problem(401, "authentication_required", "Sign in to continue")
        token = request.cookies.get(self.session_name, "")
        if len(token) != 43:
            raise Problem(401, "authentication_required", "Sign in to continue")
        if request.method not in {"GET", "HEAD", "OPTIONS"}:
            self.csrf(request)
        with self.database.transaction() as db:
            token_hash = digest(token)
            set_context(db, "session_hash", token_hash)
            row = (
                query(
                    db,
                    """
                SELECT u.idp_issuer, u.idp_subject, s.expires_at
                FROM browser_sessions s JOIN users u ON u.id = s.user_id
                WHERE s.token_hash = :token AND u.active AND s.expires_at > clock_timestamp()
            """,
                    token=token_hash,
                )
                .mappings()
                .first()
            )
        if row is None:
            raise Problem(401, "authentication_required", "Sign in to continue")
        return Identity(
            row["idp_issuer"],
            row["idp_subject"],
            "manual",
            frozenset({WEB_SCOPE}),
            int(row["expires_at"].timestamp()),
            self.settings.web_client_id,
            browser_session=True,
            session_hash=token_hash,
        )

    def _remove(self, db, token):
        if len(token) == 43:
            token_hash = digest(token)
            set_context(db, "session_hash", token_hash)
            query(db, "DELETE FROM browser_sessions WHERE token_hash = :token", token=token_hash)

    def logout(self, request):
        self.csrf(request)
        with self.database.transaction() as db:
            self._remove(db, request.cookies.get(self.session_name, ""))
        response = Response(status_code=204)
        self.cookie(response, self.session_name, "", 0)
        return response

    def user_id(self, db, identity):
        user_id = query(
            db,
            """
            SELECT id FROM users WHERE idp_issuer = :issuer AND idp_subject = :subject AND active
        """,
            issuer=identity.issuer,
            subject=identity.subject,
        ).scalar_one_or_none()
        if not user_id:
            raise Problem(403, "account_unavailable", "This identity is not provisioned")
        return user_id

    def workspaces(self, identity, cursor, limit):
        with self.database.transaction() as db:
            user_id = self.user_id(db, identity)
            set_context(db, "user_id", str(user_id))
            rows = (
                query(
                    db,
                    """
                SELECT w.id, w.name, w.currency, w.timezone, w.mutation_frozen, w.security_version FROM workspaces w
                WHERE w.active AND EXISTS (
                    SELECT 1 FROM memberships m
                    WHERE m.workspace_id = w.id AND m.user_id = :user AND m.active
                ) AND (CAST(:cursor AS uuid) IS NULL OR w.id < :cursor)
                ORDER BY w.id DESC LIMIT :limit
            """,
                    user=user_id,
                    cursor=cursor,
                    limit=limit + 1,
                )
                .mappings()
                .all()
            )
        return Page[Workspace](
            items=[Workspace(**row) for row in rows[:limit]],
            next_cursor=str(rows[limit - 1]["id"]) if len(rows) > limit else None,
        )

    def onboard(self, identity, body, correlation_id):
        if not self.settings.enable_signup or not identity.browser_session:
            raise Problem(403, "signup_unavailable", "Workspace signup is unavailable")
        try:
            ZoneInfo(body.timezone)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise Problem(422, "invalid_timezone", "Choose an IANA timezone", "timezone") from exc
        return self._provision(identity, body, correlation_id)

    def _provision(self, identity, body, correlation_id):
        workspace_id, org_id = uuid4(), uuid4()
        with self.database.tenant(workspace_id) as db:
            user_id = self.user_id(db, identity)
            query(db, "SELECT pg_advisory_xact_lock(hashtextextended(:id, 0))", id=str(user_id))
            set_context(db, "user_id", str(user_id))
            existing = query(
                db,
                """
                SELECT workspace_id FROM memberships WHERE user_id = :user AND role_key = 'owner'
                AND active LIMIT 1
            """,
                user=user_id,
            ).scalar_one_or_none()
            if existing:
                raise Problem(
                    409, "workspace_already_created", "This identity already owns a workspace"
                )
            set_context(db, "user_id", "")
            query(
                db,
                "INSERT INTO organizations (id,name) VALUES (:id,:name)",
                id=org_id,
                name=body.name,
            )
            query(
                db,
                """
                INSERT INTO workspaces (id,organization_id,name,currency,timezone)
                VALUES (:id,:org,:name,'INR',:timezone)
            """,
                id=workspace_id,
                org=org_id,
                name=body.name,
                timezone=body.timezone,
            )
            query(
                db,
                """
                INSERT INTO memberships (workspace_id,user_id,role_key) VALUES (:ws,:user,'owner')
            """,
                ws=workspace_id,
                user=user_id,
            )
            if body.dataset == "synthetic":
                seed_synthetic(db, workspace_id)
            query(
                db,
                """
                INSERT INTO audit_events
                  (id,workspace_id,actor_id,action,resource_id,revision_after,correlation_id)
                VALUES (:id,:ws,:actor,'workspace.created',:ws,1,:correlation)
            """,
                id=uuid4(),
                ws=workspace_id,
                actor=user_id,
                correlation=correlation_id,
            )
        return Workspace(
            id=workspace_id,
            name=body.name,
            currency="INR",
            timezone=body.timezone,
            mutation_frozen=False,
        )


@router.get("/auth/login", response_class=RedirectResponse, status_code=303)
def login(request: Request):
    return request.app.state.browser.start()


@router.get("/auth/callback", response_class=RedirectResponse, status_code=303)
def callback(
    request: Request,
    state: Annotated[str | None, Query(max_length=128)] = None,
    code: Annotated[str | None, Query(max_length=4096)] = None,
):
    return request.app.state.browser.finish(request, state, code)


@router.post("/auth/logout", status_code=204)
def logout(request: Request) -> Response:
    return request.app.state.browser.logout(request)


@router.get("/auth/session")
def session(request: Request) -> BrowserSession:
    browser = request.app.state.browser
    identity = browser.identity(request)
    with browser.database.transaction() as db:
        return BrowserSession(user_id=browser.user_id(db, identity), expires_at=identity.expires_at)


@router.post("/workspaces", status_code=201)
def onboard(request: Request, body: WorkspaceCreate) -> Workspace:
    browser = request.app.state.browser
    return browser.onboard(browser.identity(request), body, request.state.correlation_id)
