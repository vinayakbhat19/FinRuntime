// View models shared by the screen components and the development fixtures.
export type RoleKey =
  | 'owner'
  | 'finance_admin'
  | 'designer'
  | 'operator'
  | 'reviewer'
  | 'auditor'

export type WorkspaceStatus = 'ACTIVE' | 'FROZEN' | 'ARCHIVED'

export interface UserIdentity {
  id: string
  email?: string
  display_name: string
  idp_issuer?: string
  idp_subject?: string
}

export interface WorkspaceSummary {
  id: string
  organization_id?: string
  name: string
  currency: string
  timezone: string
  status: WorkspaceStatus
  mutation_frozen: boolean
  version: number
  created_at?: string
}

export interface MeResponse {
  user: UserIdentity
  workspace: WorkspaceSummary
  role_key: RoleKey
  scopes: string[]
  can_approve_sensitive: boolean
}

export interface CapabilitiesResponse {
  max_fields_per_module: number
  max_rules_per_revision: number
  max_formula_depth: number
  max_page_size: number
  max_forecast_horizon_months: number
  supported_field_types: FieldType[]
  supported_currencies: string[]
  caller_scopes: string[]
  realtime_mode: 'sse_with_polling_fallback' | 'polling'
}

export interface OverviewResponse {
  workspace_id: string
  currency: string
  as_of?: string
  actual_set_version: number | null
  budget_version_name?: string
  budget_version_no?: number
  opening_cash: string | null
  mtd_inflow: string | null
  mtd_outflow: string | null
  mtd_net: string | null
  pending_proposals_count: number
  active_modules_count: number
  active_connections_count?: number
  latest_forecast_id: string | null
  latest_forecast_depletion_month?: number | null
}

export interface ActualRow {
  id: string
  period: string
  category_key: string
  category_label: string
  kind: 'inflow' | 'outflow'
  amount: string
  currency: string
  external_ref: string | null
}

export interface BudgetVersion {
  id: string
  name: string
  version_no: number
  currency: string
  approved_at?: string
}

export interface BudgetVarianceRow {
  period: string
  category_key: string
  category_label: string
  kind: 'expense' | 'revenue'
  planned_amount: string
  actual_amount: string
  variance_amount: string
  variance_pct: string | null
  favorable: boolean | null
}

export interface BudgetVarianceResponse {
  workspace_id: string
  currency: string
  as_of?: string
  actual_set_version: number | null
  budget_version: BudgetVersion | null
  rows: BudgetVarianceRow[]
}

export interface ForecastPreviewRequest {
  opening_cash: string
  monthly_cash_inflow: string
  monthly_cash_outflow: string
  inflow_growth_rate: string
  outflow_growth_rate: string
  horizon_months: number
  currency: string
  period_start: string
  source_snapshot_id: string | null
}

export interface ForecastPeriodRow {
  month_index: number
  period: string
  inflow: string
  outflow: string
  net_cash_flow: string
  closing_cash: string
  shortfall: boolean
}

export interface ForecastPreviewResponse {
  engine_version: string
  currency: string
  inputs: ForecastPreviewRequest
  periods: ForecastPeriodRow[]
  depletion_month: number | null
  warnings: string[]
  source_snapshot_hash: string | null
  input_hash: string
  preview_hash: string
  computed_at: string
}

export interface ForecastRun {
  id: string
  workspace_id: string
  actual_set_id: string | null
  actual_hash: string | null
  assumptions: ForecastPreviewRequest
  periods: ForecastPeriodRow[]
  depletion_month: number | null
  warnings: string[]
  input_hash: string
  engine_version: string
  currency: string
  proposal_id: string
  created_at: string
}

export type FieldType =
  | 'text'
  | 'long_text'
  | 'integer'
  | 'decimal'
  | 'money'
  | 'boolean'
  | 'date'
  | 'select'

export interface ModuleField {
  key: string
  label?: string
  type: FieldType
  required?: boolean
  currency?: string
  min?: string
  max?: string
  options?: string[]
  default_value?: string | number | boolean
}

export type RuleOperator = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'exists'

export interface ModuleRuleCondition {
  field: string
  op: RuleOperator
  value: string | string[] | boolean
}

export interface ModuleRule {
  key: string
  when: ModuleRuleCondition
  action: {
    type: 'require_review' | 'block' | 'warn' | 'allow'
    role?: RoleKey
    message?: string
  }
}

export interface ModuleWorkflow {
  initial: string
  states: string[]
  transitions?: Array<{
    from: string
    to: string
    allowed_roles: RoleKey[]
  }>
}

export interface ModuleConfig {
  format_version: 1
  module_key: string
  label: string
  description?: string
  fields: ModuleField[]
  rules: ModuleRule[]
  workflow: ModuleWorkflow
}

export interface ModuleSummary {
  id: string
  workspace_id: string
  key: string
  label: string
  live_revision_id?: string
  revision_no: number
  version: number
  active: boolean
  record_count?: number
}

export interface ModuleDetail extends ModuleSummary {
  config: ModuleConfig
  config_hash?: string
  applied_at?: string
}

export interface RuleEvaluation {
  id: string
  policy_revision_id: string
  outcome: 'allow' | 'warn' | 'require_review' | 'block'
  rule_key: string
  reason: string
  matched_field?: string
  actual_value?: string
  expected_value?: string
  engine_version: string
  evaluated_at?: string
}

export interface TransitionHistoryItem {
  id: string
  from_state: string
  to_state: string
  actor_name: string
  proposal_id: string
  policy_revision_id: string
  created_at: string
}

export interface ModuleRecord {
  id: string
  workspace_id: string
  module_id: string
  module_key: string
  schema_revision_id?: string
  schema_revision_no: number
  state: string
  values: Record<string, string | number | boolean | null>
  version: number
  created_by?: string
  updated_at?: string
  latest_evaluation?: RuleEvaluation | null
  transitions?: TransitionHistoryItem[]
}

export interface PolicySummary {
  id: string
  workspace_id: string
  key: string
  label: string
  scope_type: 'module' | 'workspace' | 'budget'
  scope_ref: string
  active_revision_no: number
  version: number
  definition: {
    threshold?: string
    currency?: string
    required_role?: RoleKey
    description?: string
    [key: string]: unknown
  }
  updated_at?: string
}

export type ProposalOrigin = 'manual' | 'mcp' | 'system'
export type ApprovalClass = 'self_confirm' | 'independent'
export type ProposalStatus =
  | 'pending'
  | 'executed'
  | 'rejected'
  | 'expired'
  | 'stale'
  | 'cancelled'

export type ProposalKind =
  | 'module.create'
  | 'module.update'
  | 'record.create'
  | 'record.update'
  | 'record.transition'
  | 'policy.update'
  | 'budget.update'
  | 'actuals.replace'
  | 'forecast.save'
  | 'workspace.unfreeze'

export interface ProposalPreview {
  summary: string
  before: Record<string, unknown> | null
  after: Record<string, unknown>
  warnings: string[]
  affected_resource?: string
  policy_rule_triggered?: string | null
}

export interface Proposal {
  id: string
  workspace_id: string
  author_id: string
  author_name: string
  connection_id: string | null
  connection_label: string | null
  origin: ProposalOrigin
  kind: ProposalKind
  target_id: string | null
  expected_target_version: number | null
  payload: Record<string, unknown>
  payload_hash: string
  preview: ProposalPreview
  review_policy_revision: number
  approval_class: ApprovalClass
  required_role?: RoleKey
  eligible_actions?: ('approve' | 'reject')[]
  reason: string
  status: ProposalStatus
  version: number
  expires_at: string
  created_at: string
  decided_at?: string | null
  decided_by_name?: string | null
  decision_reason?: string | null
  execution_result_ref?: Record<string, unknown> | null
}

export interface CreateProposalRequest {
  kind: ProposalKind
  target_id: string | null
  expected_target_version: number | null
  payload: Record<string, unknown>
  reason: string
  idempotency_key: string
}

export interface DecideProposalRequest {
  decision: 'approve' | 'reject'
  expected_payload_hash: string
  reason: string
  idempotency_key: string
}

export interface DecideProposalResponse {
  proposal_id: string
  status: ProposalStatus
  version: number
  result_ref: Record<string, unknown> | null
  committed_at?: string
}

export interface AuditEvent {
  id: string
  workspace_id: string
  actor_id: string
  actor_name: string
  connection_id: string | null
  origin: ProposalOrigin
  action: string
  entity_type: string
  entity_id: string
  proposal_id: string | null
  revision_before: number | null
  revision_after: number | null
  correlation_id: string
  redacted_diff: Record<string, unknown>
  outcome: 'success' | 'denied' | 'conflict' | 'rejected'
  created_at: string
}

export type WorkspaceEventType =
  | 'proposal.created'
  | 'proposal.rejected'
  | 'proposal.executed'
  | 'proposal.expired'
  | 'proposal.stale'
  | 'proposal.cancelled'
  | 'policy.updated'
  | 'module.published'
  | 'record.updated'
  | 'forecast.saved'
  | 'connection.revoked'
  | 'workspace.frozen'

export interface WorkspaceEvent {
  proposal_origin?: 'manual' | 'mcp' | null
  event_id: string
  sequence: number
  type: string
  workspace_id: string
  resource_id: string
  resource_version: number
  created_at: string
}

export interface Connection {
  id: string
  workspace_id?: string
  user_id?: string
  client_label: string
  mcp_endpoint: string
  scopes: string[]
  status: 'active' | 'revoked' | 'expired'
  auth_subject?: string
  created_at?: string
  last_used_at?: string | null
  expires_at: string
  revoked_at: string | null
}

export interface HealthStatus {
  api: 'ok' | 'degraded' | 'down'
  database: 'ok' | 'down'
  realtime: 'connected' | 'polling' | 'reconnecting'
  version?: string
  checked_at?: string
}

export interface ApiErrorPayload {
  code: string
  message: string
  field_path?: string | null
  correlation_id: string
}
