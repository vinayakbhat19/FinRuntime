from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Security
from fastapi.security import APIKeyCookie, HTTPAuthorizationCredentials, HTTPBearer

from .auth import Identity
from .contracts import (
    AuditEvent,
    Capabilities,
    Connection,
    ConnectionCreate,
    ContainmentRequest,
    DecisionRequest,
    DecisionResult,
    ErrorResponse,
    ForecastInput,
    ForecastPreview,
    ForecastSaved,
    Membership,
    Page,
    Proposal,
    ProposalCreate,
    ProposalPreview,
    ProposalPreviewRequest,
    ReviewerAssignment,
    ReviewerBootstrap,
    Status,
    Workspace,
    WorkspaceEvent,
)
from .financial_models import ApprovedActual, BudgetVersion, Overview, VarianceReport
from .module_models import ModuleConfig, ModuleDetail, PolicyDetail, RecordDetail
from .runtime import Runtime

ERRORS = {code: {"model": ErrorResponse} for code in (401, 403, 404, 409, 413, 422, 429, 503)}
router = APIRouter(prefix="/api/v1/workspaces/{workspace_id}", responses=ERRORS)
bearer = HTTPBearer(auto_error=False)
browser_cookie = APIKeyCookie(
    name="__Host-finruntime", scheme_name="BrowserSessionCookie", auto_error=False
)
Limit = Annotated[int, Query(ge=1, le=50)]


def human(
    request: Request,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Security(bearer)],
    _session_cookie: Annotated[str | None, Security(browser_cookie)],
) -> Identity:
    if not credentials:
        return request.app.state.browser.identity(request)
    return request.app.state.verifier.verify(credentials.credentials, "manual")


def get_runtime(request: Request) -> Runtime:
    return request.app.state.runtime


Human = Annotated[Identity, Depends(human)]
Service = Annotated[Runtime, Depends(get_runtime)]


@router.get("/me")
def me(workspace_id: UUID, identity: Human, runtime: Service) -> Membership:
    return runtime.me(workspace_id, identity)


@router.get("/capabilities")
def capabilities(workspace_id: UUID, identity: Human, runtime: Service) -> Capabilities:
    return runtime.capabilities(workspace_id, identity)


@router.post("/analytics/forecast/preview")
def forecast_preview(
    workspace_id: UUID,
    body: ForecastInput,
    identity: Human,
    runtime: Service,
) -> ForecastPreview:
    return runtime.forecast_preview(workspace_id, identity, body)


@router.get("/forecasts")
def forecasts(
    workspace_id: UUID,
    identity: Human,
    runtime: Service,
    cursor: UUID | None = None,
    limit: Limit = 50,
) -> Page[ForecastSaved]:
    return runtime.forecasts(workspace_id, identity, cursor=cursor, limit=limit)


@router.get("/forecasts/{forecast_id}")
def forecast(
    workspace_id: UUID,
    forecast_id: UUID,
    identity: Human,
    runtime: Service,
) -> ForecastSaved:
    return runtime.forecasts(workspace_id, identity, forecast_id=forecast_id)


@router.post("/proposals/preview")
def preview(
    workspace_id: UUID,
    body: ProposalPreviewRequest,
    identity: Human,
    runtime: Service,
) -> ProposalPreview:
    return runtime.preview(workspace_id, identity, body)


@router.post("/proposals", status_code=201)
def create(
    workspace_id: UUID,
    body: ProposalCreate,
    identity: Human,
    runtime: Service,
    request: Request,
) -> Proposal:
    return runtime.create(workspace_id, identity, body, request.state.correlation_id)


@router.get("/proposals")
def proposals(
    workspace_id: UUID,
    identity: Human,
    runtime: Service,
    cursor: UUID | None = None,
    limit: Limit = 50,
    status: Status | None = None,
) -> Page[Proposal]:
    return runtime.proposals(workspace_id, identity, cursor=cursor, limit=limit, status=status)


@router.get("/proposals/{proposal_id}")
def proposal(
    workspace_id: UUID,
    proposal_id: UUID,
    identity: Human,
    runtime: Service,
) -> Proposal:
    return runtime.proposals(workspace_id, identity, proposal_id=proposal_id)


@router.post("/proposals/{proposal_id}/decision")
def decide(
    workspace_id: UUID,
    proposal_id: UUID,
    body: DecisionRequest,
    identity: Human,
    runtime: Service,
    request: Request,
) -> DecisionResult:
    return runtime.decide(workspace_id, identity, proposal_id, body, request.state.correlation_id)


@router.get("/events")
def events(
    workspace_id: UUID,
    identity: Human,
    runtime: Service,
    after: Annotated[int, Query(ge=0, le=9223372036854775807)] = 0,
    limit: Limit = 50,
) -> Page[WorkspaceEvent]:
    return runtime.events(workspace_id, identity, after=after, limit=limit)


@router.get("/audit")
def audit(
    workspace_id: UUID,
    identity: Human,
    runtime: Service,
    cursor: UUID | None = None,
    limit: Limit = 50,
) -> Page[AuditEvent]:
    return runtime.audit(workspace_id, identity, cursor=cursor, limit=limit)


@router.get("/connections")
def connections(
    workspace_id: UUID,
    identity: Human,
    runtime: Service,
    cursor: UUID | None = None,
    limit: Limit = 50,
) -> Page[Connection]:
    return runtime.connections(workspace_id, identity, cursor=cursor, limit=limit)


@router.post("/connections/{connection_id}/revoke")
def revoke(
    workspace_id: UUID,
    connection_id: UUID,
    body: ContainmentRequest,
    identity: Human,
    runtime: Service,
    request: Request,
) -> Connection:
    return runtime.revoke(workspace_id, identity, connection_id, body, request.state.correlation_id)


@router.post("/admin/freeze")
def freeze(
    workspace_id: UUID,
    body: ContainmentRequest,
    identity: Human,
    runtime: Service,
    request: Request,
) -> Workspace:
    return runtime.freeze(workspace_id, identity, body, request.state.correlation_id)


directory = APIRouter(prefix="/api/v1", responses=ERRORS)


@directory.get("/workspaces")
def workspaces(
    request: Request,
    identity: Human,
    cursor: UUID | None = None,
    limit: Limit = 50,
) -> Page[Workspace]:
    return request.app.state.browser.workspaces(identity, cursor, limit)


@router.post("/models/validate")
def validate_model(
    workspace_id: UUID,
    body: ModuleConfig,
    identity: Human,
    runtime: Service,
) -> ModuleConfig:
    return runtime.validate_model(workspace_id, identity, body)


@router.get("/modules")
def module_list(
    workspace_id: UUID,
    identity: Human,
    runtime: Service,
    cursor: UUID | None = None,
    limit: Limit = 50,
) -> Page[ModuleDetail]:
    return runtime.module_data(workspace_id, identity, cursor=cursor, limit=limit)


@router.get("/modules/{module_id}")
def module_detail(
    workspace_id: UUID,
    module_id: UUID,
    identity: Human,
    runtime: Service,
) -> ModuleDetail:
    return runtime.module_data(workspace_id, identity, module_id=module_id)


@router.get("/modules/{module_id}/records")
def record_list(
    workspace_id: UUID,
    module_id: UUID,
    identity: Human,
    runtime: Service,
    cursor: UUID | None = None,
    limit: Limit = 50,
) -> Page[RecordDetail]:
    return runtime.record_data(
        workspace_id, identity, module_id=module_id, cursor=cursor, limit=limit
    )


@router.get("/records/{record_id}")
def record_detail(
    workspace_id: UUID,
    record_id: UUID,
    identity: Human,
    runtime: Service,
) -> RecordDetail:
    return runtime.record_data(workspace_id, identity, record_id=record_id)


@router.get("/policies")
def policy_list(
    workspace_id: UUID,
    identity: Human,
    runtime: Service,
    cursor: UUID | None = None,
    limit: Limit = 50,
) -> Page[PolicyDetail]:
    return runtime.policies(workspace_id, identity, cursor=cursor, limit=limit)


@router.get("/overview")
def overview(workspace_id: UUID, identity: Human, runtime: Service) -> Overview:
    return runtime.overview(workspace_id, identity)


@router.get("/actuals")
def actuals(
    workspace_id: UUID,
    identity: Human,
    runtime: Service,
    cursor: UUID | None = None,
    limit: Limit = 50,
) -> Page[ApprovedActual]:
    return runtime.actuals(workspace_id, identity, cursor=cursor, limit=limit)


@router.get("/budgets")
def budget(workspace_id: UUID, identity: Human, runtime: Service) -> BudgetVersion | None:
    return runtime.budget(workspace_id, identity)


@router.get("/budgets/variance")
def variance(
    workspace_id: UUID, identity: Human, runtime: Service, period: date | None = None
) -> VarianceReport:
    return runtime.variance(workspace_id, identity, period=period)


@router.post("/proposals/{proposal_id}/cancel")
def cancel(
    workspace_id: UUID,
    proposal_id: UUID,
    body: ContainmentRequest,
    identity: Human,
    runtime: Service,
    request: Request,
) -> Proposal:
    return runtime.cancel(workspace_id, identity, proposal_id, body, request.state.correlation_id)


@router.post("/connections", status_code=201)
def grant_connection(
    workspace_id: UUID,
    body: ConnectionCreate,
    identity: Human,
    runtime: Service,
    request: Request,
) -> Connection:
    return runtime.create_connection(workspace_id, identity, body, request.state.correlation_id)


@router.post("/admin/bootstrap-reviewer", status_code=201)
def bootstrap_reviewer(
    workspace_id: UUID,
    body: ReviewerBootstrap,
    identity: Human,
    runtime: Service,
    request: Request,
) -> ReviewerAssignment:
    return runtime.bootstrap_reviewer(workspace_id, identity, body, request.state.correlation_id)


@router.get("/settings")
def workspace_settings(workspace_id: UUID, identity: Human, runtime: Service) -> Membership:
    return runtime.me(workspace_id, identity)
