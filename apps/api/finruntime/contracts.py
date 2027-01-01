from datetime import date, datetime
from typing import Annotated, Generic, Literal, TypeVar
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from .financial_models import ActualsPayload, BudgetPayload
from .module_models import ModulePayload, PolicyPayload, RecordPayload, SubmissionPayload

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
Key = Annotated[str, StringConstraints(pattern=r"^[a-zA-Z0-9._:-]{8,128}$")]
Digest = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$")]
Money = Annotated[str, StringConstraints(pattern=r"^-?(0|[1-9][0-9]{0,13})(\.[0-9]{1,2})?$")]
Rate = Annotated[str, StringConstraints(pattern=r"^-?(0|1)(\.[0-9]{1,6})?$")]
Role = Literal["owner", "finance_admin", "designer", "operator", "reviewer", "auditor"]
Status = Literal["pending", "executed", "rejected", "expired", "stale", "cancelled"]
Kind = Literal[
    "forecast.save",
    "module.create",
    "module.update",
    "record.create",
    "record.update",
    "record.transition",
    "policy.update",
    "budget.update",
    "actuals.replace",
    "workspace.unfreeze",
]
Scope = Literal[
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
]
T = TypeVar("T")


class Contract(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ErrorResponse(Contract):
    code: str
    message: str
    field_path: str | None = None
    correlation_id: UUID


class Page(Contract, Generic[T]):
    items: list[T]
    next_cursor: str | None


class Health(Contract):
    status: Literal["ok", "ready"]


class Workspace(Contract):
    id: UUID
    name: str
    currency: Literal["INR"]
    timezone: str
    mutation_frozen: bool
    security_version: int = 1


class Membership(Contract):
    user_id: UUID
    workspace: Workspace
    roles: list[Role]
    permissions: list[str]


class Capabilities(Contract):
    currency: Literal["INR"] = "INR"
    max_forecast_months: Literal[12] = 12
    max_page_size: Literal[50] = 50
    proposal_kinds: list[Kind]
    forecast_sources: list[Literal["explicit", "approved_snapshot"]]
    event_delivery: Literal["polling"] = "polling"
    permissions: list[str]


class ForecastInput(Contract):
    opening_cash: Money
    monthly_cash_inflow: Money
    monthly_cash_outflow: Money
    inflow_growth_rate: Rate
    outflow_growth_rate: Rate
    horizon_months: int = Field(strict=True, ge=1, le=12)
    currency: Literal["INR"]
    period_start: date
    source_snapshot_id: UUID | None = None

    @field_validator("period_start")
    @classmethod
    def first_of_month(cls, value: date) -> date:
        if value.day != 1 or not 1900 <= value.year <= 9998:
            raise ValueError("Use the first day of a month between 1900 and 9998")
        return value


class ForecastPeriod(Contract):
    period: date
    inflow: str
    outflow: str
    net_cash_flow: str
    closing_cash: str


class ForecastPreview(Contract):
    engine_version: str
    currency: Literal["INR"]
    inputs: ForecastInput
    periods: list[ForecastPeriod]
    depletion_month: int | None
    warnings: list[str]
    source_version: int | None = None
    source_hash: Digest | None = None
    input_hash: Digest
    preview_hash: Digest
    computed_at: datetime


class ForecastSaved(ForecastPreview):
    id: UUID
    proposal_id: UUID
    created_at: datetime


class ForecastPayload(Contract):
    inputs: ForecastInput
    expected_preview_hash: Digest


class UnfreezePayload(Contract):
    action: Literal["unfreeze"]


class ProposalPreviewRequest(Contract):
    kind: Kind
    target_id: UUID | None = None
    expected_target_version: Annotated[int, Field(strict=True, ge=1)] | None = None
    payload: (
        ForecastPayload
        | ModulePayload
        | RecordPayload
        | SubmissionPayload
        | PolicyPayload
        | BudgetPayload
        | ActualsPayload
        | UnfreezePayload
    )
    reason: Text

    @model_validator(mode="after")
    def matches_intent(self):
        shapes = {
            "forecast.save": ForecastPayload,
            "module.create": ModulePayload,
            "module.update": ModulePayload,
            "record.create": RecordPayload,
            "record.update": RecordPayload,
            "record.transition": SubmissionPayload,
            "policy.update": PolicyPayload,
            "budget.update": BudgetPayload,
            "actuals.replace": ActualsPayload,
            "workspace.unfreeze": UnfreezePayload,
        }
        if not isinstance(self.payload, shapes[self.kind]):
            raise ValueError("Payload does not match the proposal kind")  # noqa: TRY004
        creating = self.kind in {"forecast.save", "module.create", "record.create"}
        if creating and (self.target_id is not None or self.expected_target_version is not None):
            raise ValueError("Create intents do not take target metadata")
        if self.kind in {"budget.update", "actuals.replace"}:
            if (self.target_id is None) != (self.expected_target_version is None):
                raise ValueError("Supply both target and version, or neither")
        elif not creating and (self.target_id is None or self.expected_target_version is None):
            raise ValueError("Existing targets require an ID and expected version")
        return self


class ProposalCreate(ProposalPreviewRequest):
    idempotency_key: Key


class ProposalDiff(Contract):
    before: dict | None = None
    after: ForecastPreview | dict
    warnings: list[str]


class ProposalPreview(Contract):
    preview: ProposalDiff
    required_approval: Literal["independent", "self_confirm"] = "independent"
    required_roles: list[Role]


class ResourceRef(Contract):
    id: UUID
    type: Literal["forecast", "module", "record", "budget", "workspace", "actuals"]
    version: int = 1


class Proposal(ProposalPreview):
    proposal_id: UUID
    workspace_id: UUID
    kind: Kind
    origin: Literal["manual", "mcp"]
    status: Status
    version: int
    payload: (
        ForecastPayload
        | ModulePayload
        | RecordPayload
        | SubmissionPayload
        | PolicyPayload
        | BudgetPayload
        | ActualsPayload
        | UnfreezePayload
    )
    target_id: UUID | None = None
    expected_target_version: int | None = None
    payload_hash: Digest
    approval_url: str
    author_id: UUID
    reason: Text
    created_at: datetime
    expires_at: datetime
    review_policy_revision: int
    eligible_actions: list[Literal["approve", "reject"]]
    result: ResourceRef | None


class DecisionRequest(Contract):
    decision: Literal["approve", "reject"]
    expected_payload_hash: Digest
    reason: Text
    idempotency_key: Key


class DecisionResult(Contract):
    proposal_id: UUID
    status: Literal["executed", "rejected"]
    version: int
    result: ResourceRef | None


class ContainmentRequest(Contract):
    reason: Text


class Connection(Contract):
    last_used_at: datetime | None = None
    id: UUID
    client_label: str
    scopes: list[Scope]
    expires_at: datetime
    revoked_at: datetime | None


class AuditEvent(Contract):
    id: UUID
    actor_id: UUID
    connection_id: UUID | None
    action: str
    resource_id: UUID
    proposal_id: UUID | None
    payload_hash: Digest | None
    revision_before: int | None
    revision_after: int
    correlation_id: UUID
    created_at: datetime


class WorkspaceEvent(Contract):
    proposal_origin: Literal["manual", "mcp"] | None = None
    event_id: UUID
    sequence: int
    type: str
    workspace_id: UUID
    resource_id: UUID
    resource_version: int
    created_at: datetime


class BrowserSession(Contract):
    user_id: UUID
    expires_at: int


class WorkspaceCreate(Contract):
    dataset: Literal["empty", "synthetic"] = "empty"
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    timezone: Annotated[str, StringConstraints(min_length=1, max_length=64)] = "Asia/Kolkata"


class ConnectionCreate(Contract):
    client_id: Annotated[str, StringConstraints(min_length=1, max_length=128)]
    client_label: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)
    ]
    scopes: list[Scope] = Field(min_length=1, max_length=12)
    duration_minutes: Annotated[int, Field(strict=True, ge=5, le=1440)] = 60
    confirmed: Literal[True]


class ReviewerBootstrap(Contract):
    subject: Annotated[str, StringConstraints(min_length=1, max_length=255)]
    reason: Text


class ReviewerAssignment(Contract):
    user_id: UUID
    role: Literal["reviewer"] = "reviewer"
