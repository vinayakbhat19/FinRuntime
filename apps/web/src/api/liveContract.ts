import type { components } from '../../../../packages/contracts/types'
import { ApiClientError } from './devFixtures'
import type {
  AuditEvent, BudgetVarianceResponse, CapabilitiesResponse, Connection, CreateProposalRequest,
  ForecastPreviewRequest, ForecastPreviewResponse, ForecastRun, MeResponse, ModuleConfig,
  ModuleDetail, ModuleRecord, PolicySummary, Proposal, RoleKey, WorkspaceSummary,
} from './types'

export type Wire = components['schemas']
export type Page<T> = { items: T[]; next_cursor: string | null }

const roles: RoleKey[] = ['owner', 'finance_admin', 'reviewer', 'designer', 'operator', 'auditor']
const fields = ['text', 'long_text', 'integer', 'decimal', 'money', 'boolean', 'date', 'select'] as const

export function titleCase(key: string): string {
  return key.replace(/[._]/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase())
}

export function mapWorkspace(row: Wire['Workspace']): WorkspaceSummary {
  return { ...row, status: row.mutation_frozen ? 'FROZEN' : 'ACTIVE', version: row.security_version }
}

export function mapMe(row: Wire['Membership']): MeResponse {
  const role = roles.find((role) => row.roles.includes(role)) ?? 'auditor'
  return {
    user: { id: row.user_id, display_name: titleCase(role) },
    workspace: mapWorkspace(row.workspace),
    role_key: role,
    scopes: row.permissions,
    can_approve_sensitive: row.permissions.includes('proposal:decide'),
  }
}

export function mapCapabilities(row: Wire['Capabilities']): CapabilitiesResponse {
  return {
    max_fields_per_module: 50,
    max_rules_per_revision: 1,
    max_formula_depth: 1,
    max_page_size: row.max_page_size,
    max_forecast_horizon_months: row.max_forecast_months,
    supported_field_types: [...fields],
    supported_currencies: [row.currency],
    caller_scopes: row.permissions,
    realtime_mode: row.event_delivery,
  }
}

export function mapVariance(
  row: Wire['VarianceReport'], budget: Wire['BudgetVersion'] | null, workspaceId: string,
): BudgetVarianceResponse {
  return {
    workspace_id: workspaceId,
    currency: row.currency,
    as_of: row.snapshot?.as_of,
    actual_set_version: row.snapshot?.version ?? null,
    budget_version: budget ? { ...budget, version_no: budget.version } : null,
    rows: row.rows.map((entry) => ({
      ...entry,
      category_label: titleCase(entry.category_key),
      kind: entry.kind === 'outflow' ? 'expense' : 'revenue',
    })),
  }
}

export function forecastInput(input: ForecastPreviewRequest): Wire['ForecastInput'] {
  if (input.currency !== 'INR') throw inputError('Only INR forecasts are supported', 'currency')
  return { ...input, currency: input.currency }
}

export function mapForecast(row: Wire['ForecastPreview']): ForecastPreviewResponse {
  return {
    ...row, inputs: { ...row.inputs, source_snapshot_id: row.inputs.source_snapshot_id ?? null },
    source_snapshot_hash: row.source_hash ?? null,
    periods: row.periods.map((period, index) => ({
      ...period, month_index: index + 1, shortfall: Number(period.closing_cash) < 0,
    })),
  }
}

export function mapForecastRun(row: Wire['ForecastSaved'], workspaceId: string): ForecastRun {
  const forecast = mapForecast(row)
  return {
    ...row, workspace_id: workspaceId, assumptions: forecast.inputs, periods: forecast.periods,
    actual_set_id: forecast.inputs.source_snapshot_id, actual_hash: forecast.source_snapshot_hash,
  }
}

export function mapModule(row: Wire['ModuleDetail'], workspaceId: string): ModuleDetail {
  const config = row.config
  return {
    ...row, workspace_id: workspaceId, revision_no: row.version, active: true,
    config: {
      ...config,
      fields: config.fields.map((field) => ({
        ...field,
        label: field.label ?? undefined,
        currency: field.currency ?? undefined,
        min: field.min ?? undefined,
        max: field.max ?? undefined,
        default_value: field.default_value ?? undefined,
      })),
      rules: (config.rules ?? []).map((rule) => ({
        ...rule, action: { type: rule.action.type, role: 'reviewer' },
      })),
      workflow: {
        initial: config.workflow?.initial ?? 'draft',
        states: config.workflow?.states ?? ['draft', 'pending_review', 'approved', 'rejected'],
      },
    },
  }
}

export function wireModule(config: ModuleConfig): Wire['ModuleConfig'] {
  const workflow = config.workflow
  const states = workflow.states
  const allowed = ['draft', 'submitted', 'pending_review', 'approved', 'rejected'] as const
  const validStates = states.filter((state): state is typeof allowed[number] =>
    allowed.some((candidate) => candidate === state))
  if (workflow.initial !== 'draft' || validStates.length !== states.length || workflow.transitions?.length) {
    throw inputError('Choose the standard draft and review workflow', 'workflow')
  }
  return {
    format_version: config.format_version, module_key: config.module_key, label: config.label,
    fields: config.fields.map((field) => ({
      ...field, required: field.required ?? false, currency: field.type === 'money' ? 'INR' : null,
    })),
    rules: config.rules.map((rule) => {
      if (rule.when.op !== 'gt' || typeof rule.when.value !== 'string' ||
          rule.action.type !== 'require_review' ||
          (rule.action.role && rule.action.role !== 'reviewer')) {
        throw inputError('Use a greater-than money threshold that requires a reviewer', 'rules')
      }
      return {
        key: rule.key,
        when: { field: rule.when.field, op: 'gt', value: rule.when.value },
        action: { type: 'require_review', role: 'reviewer' },
      }
    }),
    workflow: { initial: 'draft', states: validStates },
  }
}

export function mapRecord(row: Wire['RecordDetail'], workspaceId: string, key: string): ModuleRecord {
  return {
    ...row, workspace_id: workspaceId, module_key: key, schema_revision_no: row.schema_revision,
    latest_evaluation: row.evaluation?.rule_key ? {
      id: row.id,
      policy_revision_id: String(row.evaluation.policy_revision),
      outcome: row.evaluation.requires_review ? 'require_review' : 'allow',
      rule_key: String(row.evaluation.rule_key),
      reason: `Amount ${row.evaluation.actual}, threshold ${row.evaluation.threshold}`,
      engine_version: `Policy v${row.evaluation.policy_revision}`,
    } : null,
  }
}

export function mapPolicy(row: Wire['PolicyDetail'], workspaceId: string): PolicySummary {
  return {
    ...row, workspace_id: workspaceId, label: titleCase(row.key), scope_type: 'module',
    scope_ref: row.id, active_revision_no: row.version,
    definition: { threshold: row.threshold, currency: row.currency, required_role: 'reviewer' },
  }
}

export function mapProposal(row: Wire['Proposal']): Proposal {
  return {
    ...row, id: row.proposal_id, author_name: row.author_id, connection_id: null, connection_label: null,
    target_id: row.target_id ?? null, expected_target_version: row.expected_target_version ?? null,
    approval_class: row.required_approval, execution_result_ref: row.result,
    preview: { ...row.preview, before: row.preview.before ?? null, summary: titleCase(row.kind) },
  }
}

export function mapAudit(row: Wire['AuditEvent'], workspaceId: string): AuditEvent {
  return {
    ...row, workspace_id: workspaceId, actor_name: row.actor_id,
    origin: row.connection_id ? 'mcp' : 'manual',
    entity_type: row.action.split('.')[0], entity_id: row.resource_id,
    redacted_diff: row.payload_hash ? { payload_hash: row.payload_hash } : {},
    outcome: row.action.endsWith('.rejected') ? 'rejected' : 'success',
  }
}

export function mapConnection(row: Wire['Connection']): Connection {
  return {
    ...row, mcp_endpoint: new URL('/mcp', window.location.origin).href,
    status: row.revoked_at ? 'revoked' : Date.parse(row.expires_at) <= Date.now() ? 'expired' : 'active',
  }
}

type RequiredProposal = { kind: Wire['ProposalCreate']['kind']; payload: Wire['ProposalCreate']['payload'] }

export function wireProposal(body: CreateProposalRequest, workspaceId: string): Wire['ProposalCreate'] {
  // Existing screens and fixtures use view-model payloads. Translate them at the API boundary.
  const payload = body.payload
  let intent: RequiredProposal
  switch (body.kind) {
    case 'forecast.save': {
      if (!payload.assumptions || typeof payload.preview_hash !== 'string') {
        throw inputError('Run a forecast preview before submitting', 'preview_hash')
      }
      intent = { kind: body.kind, payload: {
        inputs: forecastInput(payload.assumptions as ForecastPreviewRequest),
        expected_preview_hash: payload.preview_hash,
      } }
      break
    }
    case 'module.create':
    case 'module.update':
      intent = { kind: body.kind, payload: { config: wireModule(payload as unknown as ModuleConfig) } }
      break
    case 'record.create':
    case 'record.update':
      if (typeof payload.module_id !== 'string' || !payload.values) {
        throw inputError('Select an approved module and provide values', 'module_id')
      }
      intent = { kind: body.kind, payload: {
        module_id: payload.module_id,
        values: payload.values as Wire['RecordPayload']['values'],
      } }
      break
    case 'record.transition':
      if (payload.action !== 'submit' && payload.action !== 'approve' && payload.action !== 'reject') {
        throw inputError('Choose a record action', 'action')
      }
      intent = { kind: body.kind, payload: { action: payload.action } }
      break
    case 'policy.update':
      if (typeof payload.threshold !== 'string') throw inputError('Enter an INR threshold', 'threshold')
      intent = { kind: body.kind, payload: { threshold: payload.threshold, currency: 'INR' } }
      break
    case 'workspace.unfreeze':
      return { ...body, kind: body.kind, payload: { action: 'unfreeze' }, target_id: workspaceId }
    case 'budget.update':
    case 'actuals.replace':
      throw inputError('This screen does not publish financial datasets', 'kind')
  }
  const isCreate = body.kind === 'module.create' || body.kind === 'record.create' || body.kind === 'forecast.save'
  return {
    ...body, ...intent,
    target_id: isCreate ? null : body.target_id,
    expected_target_version: isCreate ? null : body.expected_target_version,
  }
}

function inputError(message: string, path: string): ApiClientError {
  return new ApiClientError(422, { code: 'invalid_input', message, field_path: path, correlation_id: '' })
}
