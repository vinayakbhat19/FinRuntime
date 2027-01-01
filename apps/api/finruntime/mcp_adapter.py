from datetime import date
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.auth.provider import AccessToken
from mcp.server.auth.settings import AuthSettings
from mcp.server.fastmcp import FastMCP
from mcp.server.fastmcp.exceptions import ToolError
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import ToolAnnotations
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool

from .auth import Identity, IdentityVerifier, Settings
from .contracts import (
    Capabilities,
    ForecastInput,
    ForecastPayload,
    ForecastPreview,
    Key,
    Page,
    Proposal,
    ProposalCreate,
    Text,
)
from .errors import Problem
from .financial_models import BudgetPayload, Overview, VarianceReport
from .module_models import (
    ModuleConfig,
    ModuleDetail,
    ModulePayload,
    PolicyDetail,
    PolicyPayload,
    RecordDetail,
    RecordPayload,
    SubmissionPayload,
    Values,
)
from .runtime import Runtime


class ConnectorAuth:
    def __init__(self, settings, verifier, runtime):
        self.settings = settings
        self.verifier = verifier
        self.runtime = runtime

    async def verify_token(self, token):
        try:
            identity = await run_in_threadpool(self.verifier.verify, token, "mcp")
            capabilities = await run_in_threadpool(
                self.runtime.capabilities,
                identity.workspace_id,
                identity,
                record_access=True,
            )
        except (Problem, SQLAlchemyError):
            return None
        return AccessToken(
            token=token,
            client_id=identity.client_id,
            subject=identity.subject,
            scopes=capabilities.permissions,
            expires_at=identity.expires_at,
            resource=self.settings.mcp_resource,
            claims={
                "iss": identity.issuer,
                "workspace_id": str(identity.workspace_id),
                "connection_id": str(identity.connection_id),
            },
        )


TOOL_SCOPES = {
    "get_capabilities": "capabilities:read",
    "run_forecast": "analytics:read",
    "propose_forecast_save": "forecast:propose",
    "get_proposal_status": "proposal:read",
    "list_modules": "modules:read",
    "get_module": "modules:read",
    "list_records": "records:read",
    "get_record": "records:read",
    "get_policies": "policy:read",
    "get_financial_summary": "financial:read",
    "analyze_budget_variance": "financial:read",
    "propose_budget": "budget:propose",
    "propose_module_creation": "module:propose",
    "propose_module_update": "module:propose",
    "propose_policy_update": "policy:propose",
    "propose_record_creation": "record:propose",
    "propose_record_update": "record:propose",
    "propose_record_submission": "record:propose",
}


class ScopedMCP(FastMCP):
    async def list_tools(self):
        token = get_access_token()
        scopes = token.scopes if token else []
        return [tool for tool in await super().list_tools() if TOOL_SCOPES[tool.name] in scopes]


def create_mcp(settings: Settings, verifier: IdentityVerifier, runtime: Runtime):
    server = ScopedMCP(
        "FinRuntime",
        instructions=(
            "Read and analyze authorized workspace data. Use proposal tools to request changes "
            "for independent human review. A pending proposal leaves workspace data unchanged."
        ),
        stateless_http=True,
        json_response=True,
        max_request_body_size=16384,
        token_verifier=ConnectorAuth(settings, verifier, runtime),
        auth=AuthSettings(
            issuer_url=settings.issuer,
            resource_server_url=settings.mcp_resource,
            required_scopes=["capabilities:read"],
            validate_token_resource=True,
        ),
        transport_security=TransportSecuritySettings(
            enable_dns_rebinding_protection=True,
            allowed_hosts=[urlsplit(settings.public_url).netloc],
            allowed_origins=[settings.public_url],
        ),
    )

    async def invoke(function, *args, **kwargs):
        token = get_access_token()
        if token is None or not token.claims:
            raise ToolError("authentication_required")
        identity = Identity(
            issuer=token.claims["iss"],
            subject=token.subject,
            channel="mcp",
            scopes=frozenset(token.scopes),
            expires_at=token.expires_at,
            client_id=token.client_id,
            workspace_id=UUID(token.claims["workspace_id"]),
            connection_id=UUID(token.claims["connection_id"]),
        )
        correlation = uuid4()
        if function == runtime.create:
            kwargs["correlation_id"] = correlation
        try:
            return await run_in_threadpool(
                function, identity.workspace_id, identity, *args, **kwargs
            )
        except Problem as exc:
            raise ToolError(f"{exc.code}: {exc.message} ({correlation})") from None
        except SQLAlchemyError:
            raise ToolError(f"database_unavailable ({correlation})") from None

    @server.tool(annotations=ToolAnnotations(readOnlyHint=True, openWorldHint=False))
    async def get_capabilities() -> Capabilities:
        """List permissions and proposal capabilities for the connected workspace."""
        return await invoke(runtime.capabilities)

    @server.tool(annotations=ToolAnnotations(readOnlyHint=True, openWorldHint=False))
    async def run_forecast(inputs: ForecastInput) -> ForecastPreview:
        """Preview a deterministic INR forecast from explicit assumptions. Returns a preview hash."""
        return await invoke(runtime.forecast_preview, inputs)

    @server.tool(
        annotations=ToolAnnotations(
            readOnlyHint=False,
            destructiveHint=False,
            idempotentHint=True,
            openWorldHint=False,
        )
    )
    async def propose_forecast_save(
        payload: ForecastPayload, reason: Text, idempotency_key: Key
    ) -> Proposal:
        """Create a pending forecast save proposal using the exact preview hash. A reviewer must decide."""
        request = ProposalCreate(
            kind="forecast.save",
            payload=payload,
            reason=reason,
            idempotency_key=idempotency_key,
        )
        return await invoke(runtime.create, request)

    @server.tool(annotations=ToolAnnotations(readOnlyHint=True, openWorldHint=False))
    async def get_proposal_status(proposal_id: UUID) -> Proposal:
        """Read the status and preview of a proposal created by this connection."""
        return await invoke(runtime.proposals, proposal_id=proposal_id)

    read_only = ToolAnnotations(readOnlyHint=True, openWorldHint=False)
    proposing = ToolAnnotations(
        readOnlyHint=False,
        destructiveHint=False,
        idempotentHint=True,
        openWorldHint=False,
    )

    @server.tool(annotations=read_only)
    async def list_modules(cursor: UUID | None = None) -> Page[ModuleDetail]:
        """List approved workspace module definitions."""
        return await invoke(runtime.module_data, cursor=cursor)

    @server.tool(annotations=read_only)
    async def get_module(module_id: UUID) -> ModuleDetail:
        """Read an approved module and schema version."""
        return await invoke(runtime.module_data, module_id=module_id)

    @server.tool(annotations=read_only)
    async def list_records(module_id: UUID, cursor: UUID | None = None) -> Page[RecordDetail]:
        """List permitted records from an approved module in the connected workspace."""
        return await invoke(runtime.record_data, module_id=module_id, cursor=cursor)

    @server.tool(annotations=read_only)
    async def get_record(record_id: UUID) -> RecordDetail:
        """Read a permitted record and its current version."""
        return await invoke(runtime.record_data, record_id=record_id)

    @server.tool(annotations=read_only)
    async def get_policies(cursor: UUID | None = None) -> Page[PolicyDetail]:
        """List approved spend thresholds and policy versions."""
        return await invoke(runtime.policies, cursor=cursor)

    @server.tool(annotations=proposing)
    async def propose_module_creation(
        config: ModuleConfig, reason: Text, idempotency_key: Key
    ) -> Proposal:
        """Create a pending module proposal for independent human review."""
        return await invoke(
            runtime.create,
            ProposalCreate(
                kind="module.create",
                payload=ModulePayload(config=config),
                reason=reason,
                idempotency_key=idempotency_key,
            ),
        )

    @server.tool(annotations=proposing)
    async def propose_module_update(
        module_id: UUID,
        expected_target_version: int,
        config: ModuleConfig,
        reason: Text,
        idempotency_key: Key,
    ) -> Proposal:
        """Propose a revised module definition, preserving existing field keys and types."""
        return await invoke(
            runtime.create,
            ProposalCreate(
                kind="module.update",
                target_id=module_id,
                expected_target_version=expected_target_version,
                payload=ModulePayload(config=config),
                reason=reason,
                idempotency_key=idempotency_key,
            ),
        )

    @server.tool(annotations=proposing)
    async def propose_policy_update(
        policy_id: UUID,
        expected_target_version: int,
        payload: PolicyPayload,
        reason: Text,
        idempotency_key: Key,
    ) -> Proposal:
        """Propose an INR review threshold affecting future submissions."""
        return await invoke(
            runtime.create,
            ProposalCreate(
                kind="policy.update",
                target_id=policy_id,
                expected_target_version=expected_target_version,
                payload=payload,
                reason=reason,
                idempotency_key=idempotency_key,
            ),
        )

    @server.tool(annotations=proposing)
    async def propose_record_creation(
        module_id: UUID,
        values: Values,
        reason: Text,
        idempotency_key: Key,
    ) -> Proposal:
        """Propose a new draft record. A human must review the change."""
        return await invoke(
            runtime.create,
            ProposalCreate(
                kind="record.create",
                payload=RecordPayload(module_id=module_id, values=values),
                reason=reason,
                idempotency_key=idempotency_key,
            ),
        )

    @server.tool(annotations=proposing)
    async def propose_record_update(
        module_id: UUID,
        record_id: UUID,
        expected_target_version: int,
        values: Values,
        reason: Text,
        idempotency_key: Key,
    ) -> Proposal:
        """Propose a patch to an existing draft record."""
        return await invoke(
            runtime.create,
            ProposalCreate(
                kind="record.update",
                payload=RecordPayload(module_id=module_id, values=values),
                target_id=record_id,
                expected_target_version=expected_target_version,
                reason=reason,
                idempotency_key=idempotency_key,
            ),
        )

    @server.tool(annotations=read_only)
    async def get_financial_summary() -> Overview:
        """Read the latest approved financial snapshot and active budget version."""
        return await invoke(runtime.overview)

    @server.tool(annotations=proposing)
    async def propose_record_submission(
        record_id: UUID, expected_target_version: int, reason: Text, idempotency_key: Key
    ) -> Proposal:
        """Request independent review of submitting a draft record under its current policy."""
        return await invoke(
            runtime.create,
            ProposalCreate(
                kind="record.transition",
                target_id=record_id,
                expected_target_version=expected_target_version,
                payload=SubmissionPayload(action="submit"),
                reason=reason,
                idempotency_key=idempotency_key,
            ),
        )

    @server.tool(annotations=read_only)
    async def analyze_budget_variance(period: date | None = None) -> VarianceReport:
        """Compare approved actuals and budget by month, category and cash direction."""
        return await invoke(runtime.variance, period=period)

    @server.tool(annotations=proposing)
    async def propose_budget(
        payload: BudgetPayload,
        reason: Text,
        idempotency_key: Key,
        target_id: UUID | None = None,
        expected_target_version: int | None = None,
    ) -> Proposal:
        """Propose an initial budget or a complete replacement for the active version."""
        return await invoke(
            runtime.create,
            ProposalCreate(
                kind="budget.update",
                target_id=target_id,
                expected_target_version=expected_target_version,
                payload=payload,
                reason=reason,
                idempotency_key=idempotency_key,
            ),
        )

    return server
