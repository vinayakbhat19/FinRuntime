from dataclasses import dataclass
from secrets import compare_digest
from typing import Literal
from urllib.parse import urlsplit
from uuid import UUID

import jwt
from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from .errors import Problem

MCP_SCOPES = frozenset(
    {
        "capabilities:read",
        "analytics:read",
        "forecast:propose",
        "proposal:read",
        "modules:read",
        "records:read",
        "policy:read",
        "module:propose",
        "record:propose",
        "policy:propose",
        "financial:read",
        "budget:propose",
    }
)
WEB_SCOPE = "finruntime:web"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="FINRUNTIME_")

    database_url: str | None = None
    public_url: str = "http://localhost:8000"
    issuer: str | None = None
    jwks_url: str | None = None
    web_audience: str | None = None
    web_client_id: str | None = None
    oidc_authorization_url: str | None = None
    oidc_token_url: str | None = None
    oidc_client_secret: SecretStr | None = None
    enable_signup: bool = False
    session_ttl_minutes: int = Field(default=60, ge=5, le=480)
    enable_mcp: bool = False
    connector_client_ids: list[str] = Field(default_factory=list)
    proposal_ttl_minutes: int = Field(default=60, ge=5, le=1440)

    @property
    def mcp_resource(self) -> str:
        return self.public_url + "/mcp"

    @property
    def auth_configured(self) -> bool:
        return bool(self.issuer and self.jwks_url and self.web_audience and self.web_client_id)

    @property
    def browser_login(self) -> bool:
        return bool(self.oidc_authorization_url and self.oidc_token_url)

    @model_validator(mode="after")
    def validate_configuration(self):
        public = urlsplit(self.public_url)
        loopback = public.hostname in {"localhost", "127.0.0.1", "::1"}
        if (
            not public.hostname
            or public.path
            or public.query
            or public.fragment
            or public.username
            or (public.scheme != "https" and not (loopback and public.scheme == "http"))
        ):
            raise ValueError(
                "FINRUNTIME_PUBLIC_URL must be an HTTPS origin or loopback HTTP origin"
            )
        configured = [self.issuer, self.jwks_url, self.web_audience, self.web_client_id]
        if any(configured) and not self.auth_configured:
            raise ValueError("Configure all identity settings together")
        if any(
            [self.oidc_authorization_url, self.oidc_token_url, self.oidc_client_secret]
        ) and not (self.browser_login and self.auth_configured and self.oidc_client_secret):
            raise ValueError("Configure both OIDC endpoints and the web client secret")
        if self.enable_signup and not self.browser_login:
            raise ValueError("Workspace signup requires browser login")
        for value in (self.issuer, self.jwks_url, self.oidc_authorization_url, self.oidc_token_url):
            if value:
                url = urlsplit(value)
                if (
                    url.scheme != "https"
                    or not url.hostname
                    or url.username
                    or url.fragment
                    or url.query
                ):
                    raise ValueError(
                        "Identity endpoints must be HTTPS URLs without query or fragment"
                    )
        if self.web_audience and self.web_audience == self.web_client_id:
            raise ValueError("Web API audience must be distinct from the OIDC ID-token audience")
        if self.web_audience == self.mcp_resource:
            raise ValueError("Web and MCP token audiences must be distinct")
        if self.web_client_id and self.web_client_id in self.connector_client_ids:
            raise ValueError("Connector clients must be distinct from the web client")
        if self.enable_mcp and not self.auth_configured:
            raise ValueError("MCP requires configured identity verification")
        return self


@dataclass(frozen=True)
class Identity:
    issuer: str
    subject: str
    channel: Literal["manual", "mcp"]
    scopes: frozenset[str]
    expires_at: int
    client_id: str
    workspace_id: UUID | None = None
    connection_id: UUID | None = None
    browser_session: bool = False
    session_hash: str | None = None


class IdentityVerifier:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.keys = (
            jwt.PyJWKClient(settings.jwks_url, timeout=3, lifespan=300)
            if settings.jwks_url
            else None
        )

    def _claims(self, token: str, audience: str | None):
        if not self.keys:
            raise Problem(503, "identity_unavailable", "Identity verification is unavailable")
        if not isinstance(token, str) or len(token) > 8192:
            raise ValueError("Invalid token")
        header = jwt.get_unverified_header(token)
        kid = header.get("kid")
        if not isinstance(kid, str) or not (1 <= len(kid) <= 128):
            raise ValueError("Invalid key identifier")
        if header.get("alg") != "RS256":
            raise ValueError("Unsupported signing algorithm")
        key = self.keys.get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token,
            key.key,
            algorithms=["RS256"],
            audience=audience,
            issuer=self.settings.issuer,
            options={"require": ["iss", "sub", "aud", "exp", "iat"], "strict_aud": True},
        )
        if type(claims["exp"]) is not int or not (0 < len(claims["sub"]) <= 255):
            raise ValueError("Invalid token claims")
        return claims

    def verify_login(self, token: str, nonce: str):
        try:
            claims = self._claims(token, self.settings.web_client_id)
            actual_nonce = claims.get("nonce")
            if not isinstance(actual_nonce, str) or not compare_digest(actual_nonce, nonce):
                raise ValueError("Invalid nonce")
            if claims.get("azp", self.settings.web_client_id) != self.settings.web_client_id:
                raise ValueError("Invalid authorized party")
            return claims
        except (jwt.PyJWTError, ValueError, TypeError, KeyError) as exc:
            raise Problem(401, "login_failed", "Identity could not be verified") from exc

    def verify(self, token: str, channel: Literal["manual", "mcp"]) -> Identity:
        try:
            audience = (
                self.settings.web_audience if channel == "manual" else self.settings.mcp_resource
            )
            claims = self._claims(token, audience)
            raw_scope = claims.get("scope", "")
            client_id = claims.get("client_id") or claims.get("azp")
            if not isinstance(raw_scope, str) or not isinstance(client_id, str) or not client_id:
                raise ValueError("Missing OAuth client or scope")
            if claims.get("azp") and claims["azp"] != client_id:
                raise ValueError("Ambiguous OAuth client")
            scopes = frozenset(raw_scope.split())
            if channel == "manual":
                if client_id != self.settings.web_client_id or WEB_SCOPE not in scopes:
                    raise ValueError("Invalid web access token")
                return Identity(
                    claims["iss"], claims["sub"], channel, scopes, claims["exp"], client_id
                )
            if client_id == self.settings.web_client_id or WEB_SCOPE in scopes:
                raise ValueError("Invalid connector access token")
            return Identity(
                claims["iss"],
                claims["sub"],
                channel,
                scopes & MCP_SCOPES,
                claims["exp"],
                client_id,
                UUID(claims["finruntime_workspace_id"]),
                UUID(claims["finruntime_connection_id"]),
            )
        except (jwt.PyJWTError, KeyError, ValueError, TypeError, AttributeError) as exc:
            raise Problem(401, "invalid_token", "A valid access token is required") from exc
