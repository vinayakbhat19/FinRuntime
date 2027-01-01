import type {
  ActualRow,
  ApiErrorPayload,
  AuditEvent,
  BudgetVarianceResponse,
  CapabilitiesResponse,
  Connection,
  CreateProposalRequest,
  DecideProposalRequest,
  DecideProposalResponse,
  ForecastPreviewRequest,
  ForecastPreviewResponse,
  ForecastRun,
  HealthStatus,
  MeResponse,
  ModuleConfig,
  ModuleDetail,
  ModuleRecord,
  ModuleSummary,
  OverviewResponse,
  PolicySummary,
  Proposal,
  RoleKey,
  UserIdentity,
  WorkspaceEvent,
  WorkspaceSummary,
} from './types'
import { createIdempotencyKey } from '@/lib/format'

export class ApiClientError extends Error {
  readonly status: number
  readonly code: string
  readonly field_path?: string
  readonly correlation_id: string

  constructor(status: number, payload: ApiErrorPayload) {
    super(payload.message)
    this.name = 'ApiClientError'
    this.status = status
    this.code = payload.code
    this.field_path = payload.field_path ?? undefined
    this.correlation_id = payload.correlation_id
  }
}

export interface DemoPersona {
  user: UserIdentity
  role_key: RoleKey
  scopes: string[]
  can_approve_sensitive: boolean
}

export const DEMO_PERSONAS: DemoPersona[] = [
  {
    user: {
      id: 'usr-owner-01',
      email: 'aarav@kestrelpay.in',
      display_name: 'Aarav Mehta',
      idp_issuer: 'https://auth.finruntime.local',
      idp_subject: 'sub_owner_01',
    },
    role_key: 'owner',
    scopes: [
      'financial:read',
      'analytics:read',
      'modules:read',
      'records:read',
      'policy:read',
      'proposal:read',
      'module:propose',
      'record:propose',
      'policy:propose',
      'budget:propose',
      'forecast:propose',
      'proposal:decide',
      'connection:manage',
      'workspace:admin',
      'audit:read',
    ],
    can_approve_sensitive: true,
  },
  {
    user: {
      id: 'usr-reviewer-01',
      email: 'vikram@kestrelpay.in',
      display_name: 'Vikram Rao',
      idp_issuer: 'https://auth.finruntime.local',
      idp_subject: 'sub_reviewer_01',
    },
    role_key: 'reviewer',
    scopes: [
      'financial:read',
      'analytics:read',
      'modules:read',
      'records:read',
      'policy:read',
      'proposal:read',
      'proposal:decide',
      'audit:read',
    ],
    can_approve_sensitive: true,
  },
  {
    user: {
      id: 'usr-operator-01',
      email: 'neha@kestrelpay.in',
      display_name: 'Neha Sharma',
      idp_issuer: 'https://auth.finruntime.local',
      idp_subject: 'sub_operator_01',
    },
    role_key: 'operator',
    scopes: [
      'financial:read',
      'modules:read',
      'records:read',
      'policy:read',
      'proposal:read',
      'record:propose',
    ],
    can_approve_sensitive: false,
  },
  {
    user: {
      id: 'usr-designer-01',
      email: 'rohan@kestrelpay.in',
      display_name: 'Rohan Kulkarni',
      idp_issuer: 'https://auth.finruntime.local',
      idp_subject: 'sub_designer_01',
    },
    role_key: 'designer',
    scopes: [
      'financial:read',
      'analytics:read',
      'modules:read',
      'records:read',
      'policy:read',
      'proposal:read',
      'module:propose',
      'forecast:propose',
    ],
    can_approve_sensitive: false,
  },
  {
    user: {
      id: 'usr-auditor-01',
      email: 'karan@kestrelpay.in',
      display_name: 'Karan Desai',
      idp_issuer: 'https://auth.finruntime.local',
      idp_subject: 'sub_auditor_01',
    },
    role_key: 'auditor',
    scopes: [
      'financial:read',
      'modules:read',
      'records:read',
      'policy:read',
      'proposal:read',
      'audit:read',
    ],
    can_approve_sensitive: false,
  },
]

const WORKSPACE_ID = 'ws-kestrel-inr-01'

function roundHalfEven2(num: number): number {
  const scaled = num * 100
  const floor = Math.floor(scaled)
  const diff = scaled - floor
  if (Math.abs(diff - 0.5) < 1e-9) {
    return (floor % 2 === 0 ? floor : floor + 1) / 100
  }
  return Math.round(scaled) / 100
}

function addMonthsIso(periodStart: string, offset: number): string {
  const [yStr, mStr] = periodStart.slice(0, 7).split('-')
  const y = Number(yStr) || 2027
  const m = (Number(mStr) || 1) - 1 + offset
  const d = new Date(Date.UTC(y, m, 1))
  return d.toISOString().slice(0, 10)
}

function deterministicHash(input: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  const part1 = ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).repeat(4)
  return part1.slice(0, 64)
}

type EventListener = (ev: WorkspaceEvent) => void

class DevFixtureStore {
  private currentPersonaIndex = 0
  private loggedIn = true
  private eventSeq = 14
  private listeners = new Set<EventListener>()
  private idempotencyResults = new Map<string, unknown>()

  workspace: WorkspaceSummary = {
    id: WORKSPACE_ID,
    organization_id: 'org-kestrel-01',
    name: 'KestrelPay FinOps (Synthetic Demo)',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    status: 'ACTIVE',
    mutation_frozen: false,
    version: 3,
    created_at: '2026-07-01T09:00:00Z',
  }

  capabilities: CapabilitiesResponse = {
    max_fields_per_module: 50,
    max_rules_per_revision: 20,
    max_formula_depth: 5,
    max_page_size: 50,
    max_forecast_horizon_months: 12,
    supported_field_types: [
      'text',
      'long_text',
      'integer',
      'decimal',
      'money',
      'boolean',
      'date',
      'select',
    ],
    supported_currencies: ['INR'],
    caller_scopes: DEMO_PERSONAS[0].scopes,
    realtime_mode: 'sse_with_polling_fallback',
  }

  actuals: ActualRow[] = [
    { id: 'act-1', period: '2026-07-01', category_key: 'platform_fees', category_label: 'Platform Fee Revenue', kind: 'inflow', amount: '420000.00', currency: 'INR', external_ref: 'SYN-2026-07-REV' },
    { id: 'act-2', period: '2026-07-01', category_key: 'cloud_infra', category_label: 'Cloud & Database Hosting', kind: 'outflow', amount: '145000.00', currency: 'INR', external_ref: 'SYN-2026-07-INF' },
    { id: 'act-3', period: '2026-08-01', category_key: 'platform_fees', category_label: 'Platform Fee Revenue', kind: 'inflow', amount: '465000.00', currency: 'INR', external_ref: 'SYN-2026-08-REV' },
    { id: 'act-4', period: '2026-08-01', category_key: 'cloud_infra', category_label: 'Cloud & Database Hosting', kind: 'outflow', amount: '152000.00', currency: 'INR', external_ref: 'SYN-2026-08-INF' },
    { id: 'act-5', period: '2026-09-01', category_key: 'platform_fees', category_label: 'Platform Fee Revenue', kind: 'inflow', amount: '510000.00', currency: 'INR', external_ref: 'SYN-2026-09-REV' },
    { id: 'act-6', period: '2026-09-01', category_key: 'vendor_ops', category_label: 'Vendor Operations', kind: 'outflow', amount: '198000.00', currency: 'INR', external_ref: 'SYN-2026-09-VND' },
    { id: 'act-7', period: '2026-10-01', category_key: 'platform_fees', category_label: 'Platform Fee Revenue', kind: 'inflow', amount: '545000.00', currency: 'INR', external_ref: 'SYN-2026-10-REV' },
    { id: 'act-8', period: '2026-10-01', category_key: 'vendor_ops', category_label: 'Vendor Operations', kind: 'outflow', amount: '215000.00', currency: 'INR', external_ref: 'SYN-2026-10-VND' },
    { id: 'act-9', period: '2026-11-01', category_key: 'platform_fees', category_label: 'Platform Fee Revenue', kind: 'inflow', amount: '590000.00', currency: 'INR', external_ref: 'SYN-2026-11-REV' },
    { id: 'act-10', period: '2026-11-01', category_key: 'compliance_audit', category_label: 'Compliance & Legal', kind: 'outflow', amount: '120000.00', currency: 'INR', external_ref: 'SYN-2026-11-CMP' },
    { id: 'act-11', period: '2026-12-01', category_key: 'platform_fees', category_label: 'Platform Fee Revenue', kind: 'inflow', amount: '625000.00', currency: 'INR', external_ref: 'SYN-2026-12-REV' },
    { id: 'act-12', period: '2026-12-01', category_key: 'cloud_infra', category_label: 'Cloud & Database Hosting', kind: 'outflow', amount: '175000.00', currency: 'INR', external_ref: 'SYN-2026-12-INF' },
    { id: 'act-13', period: '2026-12-01', category_key: 'vendor_ops', category_label: 'Vendor Operations', kind: 'outflow', amount: '240000.00', currency: 'INR', external_ref: 'SYN-2026-12-VND' },
    { id: 'act-14', period: '2026-12-01', category_key: 'incident_reserve', category_label: 'Unbudgeted Incident Reserve', kind: 'outflow', amount: '18500.00', currency: 'INR', external_ref: 'SYN-2026-12-INC' },
  ]

  budgetVariance: BudgetVarianceResponse = {
    workspace_id: WORKSPACE_ID,
    currency: 'INR',
    as_of: '2026-12-31T21:00:00Z',
    actual_set_version: 3,
    budget_version: {
      id: 'bver-2026-h2',
      name: 'FY26-H2 Operating Plan',
      version_no: 2,
      currency: 'INR',
      approved_at: '2026-07-02T10:30:00Z',
    },
    rows: [
      {
        period: '2026-12-01',
        category_key: 'platform_fees',
        category_label: 'Platform Fee Revenue',
        kind: 'revenue',
        planned_amount: '600000.00',
        actual_amount: '625000.00',
        variance_amount: '25000.00',
        variance_pct: '4.17',
        favorable: true,
      },
      {
        period: '2026-12-01',
        category_key: 'cloud_infra',
        category_label: 'Cloud & Database Hosting',
        kind: 'expense',
        planned_amount: '165000.00',
        actual_amount: '175000.00',
        variance_amount: '10000.00',
        variance_pct: '6.06',
        favorable: false,
      },
      {
        period: '2026-12-01',
        category_key: 'vendor_ops',
        category_label: 'Vendor Operations',
        kind: 'expense',
        planned_amount: '260000.00',
        actual_amount: '240000.00',
        variance_amount: '-20000.00',
        variance_pct: '-7.69',
        favorable: true,
      },
      {
        period: '2026-12-01',
        category_key: 'compliance_audit',
        category_label: 'Compliance & Legal',
        kind: 'expense',
        planned_amount: '120000.00',
        actual_amount: '0.00',
        variance_amount: '-120000.00',
        variance_pct: '-100.00',
        favorable: true,
      },
      {
        period: '2026-12-01',
        category_key: 'incident_reserve',
        category_label: 'Unbudgeted Incident Reserve',
        kind: 'expense',
        planned_amount: '0.00',
        actual_amount: '18500.00',
        variance_amount: '18500.00',
        variance_pct: null,
        favorable: false,
      },
    ],
  }

  modules: ModuleDetail[] = [
    {
      id: 'mod-vendor-01',
      workspace_id: WORKSPACE_ID,
      key: 'vendor_requests',
      label: 'Vendor Requests',
      live_revision_id: 'mrev-vendor-01',
      revision_no: 1,
      version: 1,
      active: true,
      record_count: 2,
      config_hash: deterministicHash('vendor_requests:v1'),
      applied_at: '2026-11-15T10:00:00Z',
      config: {
        format_version: 1,
        module_key: 'vendor_requests',
        label: 'Vendor Requests',
        description: 'Internal vendor spend authorization and procurement tracking.',
        fields: [
          { key: 'title', label: 'Request Title', type: 'text', required: true },
          { key: 'vendor_name', label: 'Vendor', type: 'text', required: true },
          { key: 'amount', label: 'Amount (INR)', type: 'money', currency: 'INR', required: true, min: '0.00' },
          { key: 'category', label: 'Category', type: 'select', required: true, options: ['cloud_infra', 'vendor_ops', 'compliance_audit'] },
          { key: 'purpose', label: 'Business Purpose', type: 'long_text', required: true },
        ],
        rules: [
          {
            key: 'spend_review',
            when: { field: 'amount', op: 'gt', value: '10000.00' },
            action: { type: 'require_review', role: 'reviewer', message: 'Requests above INR 10,000 require independent reviewer sign-off.' },
          },
        ],
        workflow: {
          initial: 'draft',
          states: ['draft', 'submitted', 'pending_review', 'approved', 'rejected'],
          transitions: [
            { from: 'draft', to: 'submitted', allowed_roles: ['operator', 'owner', 'finance_admin'] },
            { from: 'submitted', to: 'pending_review', allowed_roles: ['operator', 'owner', 'reviewer'] },
            { from: 'pending_review', to: 'approved', allowed_roles: ['reviewer', 'owner'] },
            { from: 'pending_review', to: 'rejected', allowed_roles: ['reviewer', 'owner'] },
          ],
        },
      },
    },
  ]

  records: ModuleRecord[] = [
    {
      id: 'rec-vr-01',
      workspace_id: WORKSPACE_ID,
      module_id: 'mod-vendor-01',
      module_key: 'vendor_requests',
      schema_revision_id: 'mrev-vendor-01',
      schema_revision_no: 1,
      state: 'pending_review',
      values: {
        title: 'Q1 PostgreSQL Managed Cluster Upgrade',
        vendor_name: 'CloudScale India Pvt Ltd',
        amount: '42000.00',
        category: 'cloud_infra',
        purpose: 'Increase IOPS and automated encrypted backup retention for pilot.',
      },
      version: 2,
      created_by: 'Neha Sharma',
      updated_at: '2026-12-30T14:20:00Z',
      latest_evaluation: {
        id: 'eval-01',
        policy_revision_id: 'polrev-01',
        outcome: 'require_review',
        rule_key: 'spend_review',
        reason: 'Amount 42000.00 INR exceeds threshold 10000.00 INR.',
        matched_field: 'amount',
        actual_value: '42000.00',
        expected_value: '10000.00',
        engine_version: 'rules-v1.0.0',
        evaluated_at: '2026-12-30T14:20:00Z',
      },
      transitions: [
        {
          id: 'tr-01',
          from_state: 'draft',
          to_state: 'pending_review',
          actor_name: 'Neha Sharma',
          proposal_id: 'prop-exec-01',
          policy_revision_id: 'polrev-01',
          created_at: '2026-12-30T14:20:00Z',
        },
      ],
    },
    {
      id: 'rec-vr-02',
      workspace_id: WORKSPACE_ID,
      module_id: 'mod-vendor-01',
      module_key: 'vendor_requests',
      schema_revision_id: 'mrev-vendor-01',
      schema_revision_no: 1,
      state: 'approved',
      values: {
        title: 'SSL Certificate & Domain Renewal',
        vendor_name: 'NetTrust Registrar',
        amount: '4500.00',
        category: 'cloud_infra',
        purpose: 'Annual TLS domain renewal for API ingress.',
      },
      version: 1,
      created_by: 'Neha Sharma',
      updated_at: '2026-12-28T11:05:00Z',
      latest_evaluation: {
        id: 'eval-02',
        policy_revision_id: 'polrev-01',
        outcome: 'allow',
        rule_key: 'spend_review',
        reason: 'Amount 4500.00 INR is within auto-allow threshold 10000.00 INR.',
        matched_field: 'amount',
        actual_value: '4500.00',
        expected_value: '10000.00',
        engine_version: 'rules-v1.0.0',
        evaluated_at: '2026-12-28T11:05:00Z',
      },
      transitions: [],
    },
  ]

  policies: PolicySummary[] = [
    {
      id: 'pol-refund-01',
      workspace_id: WORKSPACE_ID,
      key: 'refund_approval_threshold',
      label: 'Refund & Vendor Spend Review Threshold',
      scope_type: 'workspace',
      scope_ref: WORKSPACE_ID,
      active_revision_no: 1,
      version: 1,
      definition: {
        threshold: '10000.00',
        currency: 'INR',
        required_role: 'reviewer',
        description: 'Requires independent human reviewer when amount exceeds INR 10,000.00.',
      },
      updated_at: '2026-11-15T10:00:00Z',
    },
  ]

  forecasts: ForecastRun[] = [
    {
      id: 'fc-run-01',
      workspace_id: WORKSPACE_ID,
      actual_set_id: 'actset-03',
      actual_hash: deterministicHash('actual_set:3'),
      assumptions: {
        opening_cash: '1000000.00',
        monthly_cash_inflow: '200000.00',
        monthly_cash_outflow: '300000.00',
        inflow_growth_rate: '0.10',
        outflow_growth_rate: '0.00',
        horizon_months: 3,
        currency: 'INR',
        period_start: '2027-01-01',
        source_snapshot_id: null,
      },
      periods: [
        { month_index: 1, period: '2027-01-01', inflow: '200000.00', outflow: '300000.00', net_cash_flow: '-100000.00', closing_cash: '900000.00', shortfall: false },
        { month_index: 2, period: '2027-02-01', inflow: '220000.00', outflow: '300000.00', net_cash_flow: '-80000.00', closing_cash: '820000.00', shortfall: false },
        { month_index: 3, period: '2027-03-01', inflow: '242000.00', outflow: '300000.00', net_cash_flow: '-58000.00', closing_cash: '762000.00', shortfall: false },
      ],
      depletion_month: null,
      warnings: ['Constant cash timing assumed; excludes taxes, debt service, and working capital lag.'],
      input_hash: deterministicHash('fc-run-01'),
      engine_version: 'forecast-v1.0.0',
      currency: 'INR',
      proposal_id: 'prop-exec-01',
      created_at: '2026-12-29T16:15:00Z',
    },
  ]

  connections: Connection[] = [
    {
      id: 'conn-claude-01',
      workspace_id: WORKSPACE_ID,
      user_id: 'usr-owner-01',
      client_label: 'Claude Desktop (Remote MCP)',
      mcp_endpoint: 'https://api.finruntime.local/mcp',
      scopes: [
        'financial:read',
        'analytics:read',
        'modules:read',
        'records:read',
        'policy:read',
        'module:propose',
        'record:propose',
        'policy:propose',
        'forecast:propose',
      ],
      status: 'active',
      auth_subject: 'mcp_claude_aarav_01',
      created_at: '2026-12-20T09:30:00Z',
      last_used_at: '2026-12-31T15:40:00Z',
      expires_at: '2027-01-20T09:30:00Z',
      revoked_at: null,
    },
  ]

  proposals: Proposal[] = [
    {
      id: 'prop-pend-01',
      workspace_id: WORKSPACE_ID,
      author_id: 'usr-owner-01',
      author_name: 'Aarav Mehta (via Claude MCP)',
      connection_id: 'conn-claude-01',
      connection_label: 'Claude Desktop (Remote MCP)',
      origin: 'mcp',
      kind: 'policy.update',
      target_id: 'pol-refund-01',
      expected_target_version: 1,
      payload: {
        threshold: '15000.00',
        currency: 'INR',
        required_role: 'reviewer',
      },
      payload_hash: deterministicHash('policy.update:pol-refund-01:15000.00'),
      preview: {
        summary: 'Raise refund & vendor spend review threshold from INR 10,000.00 to INR 15,000.00.',
        before: { threshold: '10000.00', currency: 'INR', required_role: 'reviewer' },
        after: { threshold: '15000.00', currency: 'INR', required_role: 'reviewer' },
        warnings: [
          'Applies to future submissions only; existing pending_review records remain pinned to revision 1.',
          'Requires independent human reviewer (author cannot self-approve).',
        ],
        affected_resource: 'Policy: refund_approval_threshold (v1 → v2)',
        policy_rule_triggered: 'sensitive_policy_change',
      },
      review_policy_revision: 1,
      approval_class: 'independent',
      required_role: 'reviewer',
      reason: 'Align spend review threshold with Q1 vendor volume.',
      status: 'pending',
      version: 1,
      expires_at: '2027-01-07T23:59:59Z',
      created_at: '2026-12-31T15:42:00Z',
    },
    {
      id: 'prop-exec-01',
      workspace_id: WORKSPACE_ID,
      author_id: 'usr-designer-01',
      author_name: 'Rohan Kulkarni',
      connection_id: null,
      connection_label: null,
      origin: 'manual',
      kind: 'forecast.save',
      target_id: null,
      expected_target_version: null,
      payload: {
        opening_cash: '1000000.00',
        monthly_cash_inflow: '200000.00',
        monthly_cash_outflow: '300000.00',
        inflow_growth_rate: '0.10',
        outflow_growth_rate: '0.00',
        horizon_months: 3,
      },
      payload_hash: deterministicHash('forecast.save:fc-run-01'),
      preview: {
        summary: 'Save 3-month baseline cash forecast (10% inflow growth).',
        before: null,
        after: { closing_month_3: '762000.00', currency: 'INR' },
        warnings: ['Constant cash timing assumed.'],
        affected_resource: 'Forecast Run: fc-run-01',
      },
      review_policy_revision: 1,
      approval_class: 'self_confirm',
      required_role: 'reviewer',
      reason: 'Baseline Q1 cash runway projection.',
      status: 'executed',
      version: 2,
      expires_at: '2027-01-05T00:00:00Z',
      created_at: '2026-12-29T16:10:00Z',
      decided_at: '2026-12-29T16:15:00Z',
      decided_by_name: 'Vikram Rao',
      decision_reason: 'Assumptions match approved December actuals.',
      execution_result_ref: { forecast_run_id: 'fc-run-01' },
    },
  ]

  auditEvents: AuditEvent[] = [
    {
      id: 'aud-03',
      workspace_id: WORKSPACE_ID,
      actor_id: 'usr-owner-01',
      actor_name: 'Aarav Mehta',
      connection_id: 'conn-claude-01',
      origin: 'mcp',
      action: 'proposal.created',
      entity_type: 'proposal',
      entity_id: 'prop-pend-01',
      proposal_id: 'prop-pend-01',
      revision_before: null,
      revision_after: 1,
      correlation_id: 'corr-9f12a01',
      redacted_diff: { kind: 'policy.update', target: 'refund_approval_threshold', status: 'pending' },
      outcome: 'success',
      created_at: '2026-12-31T15:42:00Z',
    },
    {
      id: 'aud-02',
      workspace_id: WORKSPACE_ID,
      actor_id: 'usr-reviewer-01',
      actor_name: 'Vikram Rao',
      connection_id: null,
      origin: 'manual',
      action: 'proposal.executed',
      entity_type: 'forecast_run',
      entity_id: 'fc-run-01',
      proposal_id: 'prop-exec-01',
      revision_before: null,
      revision_after: 1,
      correlation_id: 'corr-8b44c19',
      redacted_diff: { kind: 'forecast.save', horizon_months: 3, currency: 'INR' },
      outcome: 'success',
      created_at: '2026-12-29T16:15:00Z',
    },
    {
      id: 'aud-01',
      workspace_id: WORKSPACE_ID,
      actor_id: 'usr-operator-01',
      actor_name: 'Neha Sharma',
      connection_id: null,
      origin: 'manual',
      action: 'record.created',
      entity_type: 'record',
      entity_id: 'rec-vr-01',
      proposal_id: 'prop-exec-01',
      revision_before: 1,
      revision_after: 2,
      correlation_id: 'corr-7a10d88',
      redacted_diff: { module: 'vendor_requests', state: 'pending_review' },
      outcome: 'success',
      created_at: '2026-12-30T14:20:00Z',
    },
  ]

  getMe(): MeResponse {
    if (!this.loggedIn) {
      throw new ApiClientError(401, {
        code: 'UNAUTHENTICATED',
        message: 'Sign in required.',
        correlation_id: createIdempotencyKey('corr'),
      })
    }
    const persona = DEMO_PERSONAS[this.currentPersonaIndex]
    return {
      user: persona.user,
      workspace: { ...this.workspace },
      role_key: persona.role_key,
      scopes: [...persona.scopes],
      can_approve_sensitive: persona.can_approve_sensitive,
    }
  }

  switchPersona(role: RoleKey): MeResponse {
    const idx = DEMO_PERSONAS.findIndex((p) => p.role_key === role)
    if (idx >= 0) {
      this.currentPersonaIndex = idx
      this.loggedIn = true
    }
    return this.getMe()
  }

  logout(): void {
    this.loggedIn = false
  }

  login(): MeResponse {
    this.loggedIn = true
    return this.getMe()
  }

  subscribe(listener: EventListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(type: WorkspaceEvent['type'], resourceId: string, resourceVersion: number) {
    this.eventSeq += 1
    const ev: WorkspaceEvent = {
      proposal_origin: type.startsWith('proposal.')
        ? (this.proposals.find((proposal) => proposal.id === resourceId)?.origin === 'mcp' ? 'mcp' : 'manual')
        : null,
      event_id: `evt-${this.eventSeq}`,
      sequence: this.eventSeq,
      type,
      workspace_id: this.workspace.id,
      resource_id: resourceId,
      resource_version: resourceVersion,
      created_at: new Date().toISOString(),
    }
    this.listeners.forEach((fn) => fn(ev))
  }

  getOverview(): OverviewResponse {
    const pendingCount = this.proposals.filter((p) => p.status === 'pending').length
    const activeConns = this.connections.filter((c) => c.status === 'active').length
    const latestForecast = this.forecasts[0] ?? null
    return {
      workspace_id: this.workspace.id,
      currency: this.workspace.currency,
      as_of: '2026-12-31T21:00:00Z',
      actual_set_version: 3,
      budget_version_name: this.budgetVariance.budget_version?.name,
      budget_version_no: this.budgetVariance.budget_version?.version_no,
      opening_cash: '1000000.00',
      mtd_inflow: '625000.00',
      mtd_outflow: '433500.00',
      mtd_net: '191500.00',
      pending_proposals_count: pendingCount,
      active_modules_count: this.modules.filter((m) => m.active).length,
      active_connections_count: activeConns,
      latest_forecast_id: latestForecast?.id ?? null,
      latest_forecast_depletion_month: latestForecast?.depletion_month ?? null,
    }
  }

  previewForecast(req: ForecastPreviewRequest): ForecastPreviewResponse {
    const opening = Number(req.opening_cash)
    const baseInflow = Number(req.monthly_cash_inflow)
    const baseOutflow = Number(req.monthly_cash_outflow)
    const gIn = Number(req.inflow_growth_rate)
    const gOut = Number(req.outflow_growth_rate)

    if (!Number.isFinite(opening) || !Number.isFinite(baseInflow) || !Number.isFinite(baseOutflow)) {
      throw new ApiClientError(422, {
        code: 'INVALID_DECIMAL',
        message: 'Cash amounts must be valid finite decimal numbers.',
        correlation_id: createIdempotencyKey('corr'),
      })
    }
    if (baseInflow < 0 || baseOutflow < 0) {
      throw new ApiClientError(422, {
        code: 'NEGATIVE_CASH_FLOW',
        message: 'Baseline monthly inflow and outflow must be non-negative.',
        field_path: baseInflow < 0 ? 'monthly_cash_inflow' : 'monthly_cash_outflow',
        correlation_id: createIdempotencyKey('corr'),
      })
    }
    if (gIn <= -1 || gOut <= -1 || gIn > 10 || gOut > 10) {
      throw new ApiClientError(422, {
        code: 'INVALID_GROWTH_RATE',
        message: 'Growth rates must be strictly greater than -1.00 (-100%) and at most 10.00 (+1000%).',
        field_path: gIn <= -1 || gIn > 10 ? 'inflow_growth_rate' : 'outflow_growth_rate',
        correlation_id: createIdempotencyKey('corr'),
      })
    }
    if (req.horizon_months < 1 || req.horizon_months > 12) {
      throw new ApiClientError(422, {
        code: 'INVALID_HORIZON',
        message: 'Horizon must be between 1 and 12 months.',
        field_path: 'horizon_months',
        correlation_id: createIdempotencyKey('corr'),
      })
    }

    const periods = []
    let closing = roundHalfEven2(opening)
    let depletionMonth: number | null = closing <= 0 ? 0 : null
    const warnings: string[] = [
      'Constant monthly cash timing assumed; excludes taxes, debt service, and working capital lag.',
    ]
    if (opening <= 0) {
      warnings.push('Opening cash balance is non-positive (funding shortfall at month 0).')
    }

    for (let t = 1; t <= req.horizon_months; t++) {
      const inflow = roundHalfEven2(baseInflow * Math.pow(1 + gIn, t - 1))
      const outflow = roundHalfEven2(baseOutflow * Math.pow(1 + gOut, t - 1))
      const net = roundHalfEven2(inflow - outflow)
      closing = roundHalfEven2(closing + net)
      const shortfall = closing <= 0
      if (shortfall && depletionMonth === null) {
        depletionMonth = t
      }
      periods.push({
        month_index: t,
        period: addMonthsIso(req.period_start, t - 1),
        inflow: inflow.toFixed(2),
        outflow: outflow.toFixed(2),
        net_cash_flow: net.toFixed(2),
        closing_cash: closing.toFixed(2),
        shortfall,
      })
    }

    if (depletionMonth !== null && depletionMonth > 0) {
      warnings.push(`Projected cash shortfall at month ${depletionMonth} (not overdraft availability).`)
    }

    const serialized = JSON.stringify(req)
    return {
      engine_version: 'forecast-v1.0.0',
      currency: req.currency,
      inputs: req,
      periods,
      depletion_month: depletionMonth,
      warnings,
      source_snapshot_hash: req.source_snapshot_id ? deterministicHash(req.source_snapshot_id) : null,
      input_hash: deterministicHash(serialized),
      preview_hash: deterministicHash(`${serialized}:${closing.toFixed(2)}`),
      computed_at: new Date().toISOString(),
    }
  }

  validateModuleConfig(config: ModuleConfig): { valid: boolean; errors: Array<{ path: string; message: string }> } {
    const errors: Array<{ path: string; message: string }> = []
    if (!/^[a-z][a-z0-9_]{1,40}$/.test(config.module_key)) {
      errors.push({ path: 'module_key', message: 'Module key must be lowercase snake_case (2-41 chars).' })
    }
    if (!config.label.trim()) {
      errors.push({ path: 'label', message: 'Module label is required.' })
    }
    if (config.fields.length === 0) {
      errors.push({ path: 'fields', message: 'At least one field is required.' })
    }
    const keys = new Set<string>()
    config.fields.forEach((f, idx) => {
      if (!/^[a-z][a-z0-9_]{0,39}$/.test(f.key)) {
        errors.push({ path: `fields[${idx}].key`, message: `Invalid field key "${f.key}".` })
      }
      if (keys.has(f.key)) {
        errors.push({ path: `fields[${idx}].key`, message: `Duplicate field key "${f.key}".` })
      }
      keys.add(f.key)
      if (f.type === 'select' && (!f.options || f.options.length === 0)) {
        errors.push({ path: `fields[${idx}].options`, message: 'Select fields require at least one option.' })
      }
    })
    return { valid: errors.length === 0, errors }
  }

  createProposal(req: CreateProposalRequest): Proposal {
    if (this.workspace.mutation_frozen) {
      throw new ApiClientError(409, {
        code: 'MUTATION_FROZEN',
        message: 'Workspace mutations are currently frozen by an administrator.',
        correlation_id: createIdempotencyKey('corr'),
      })
    }
    const me = this.getMe()
    const idemKey = `create:${me.user.id}:${req.idempotency_key}`
    if (this.idempotencyResults.has(idemKey)) {
      return this.idempotencyResults.get(idemKey) as Proposal
    }

    const id = `prop-${Date.now().toString(36)}`
    const payloadHash = deterministicHash(JSON.stringify({ kind: req.kind, target: req.target_id, payload: req.payload }))

    let approvalClass: Proposal['approval_class'] = 'independent'
    let summary = `Proposed ${req.kind}`
    let before: Record<string, unknown> | null = null
    let after: Record<string, unknown> = req.payload
    const warnings: string[] = []

    if (req.kind === 'policy.update') {
      const existing = this.policies.find((p) => p.id === req.target_id)
      before = existing ? { ...existing.definition } : null
      summary = `Update policy ${existing?.key ?? req.target_id ?? ''}`
      warnings.push('Applies to future evaluations only; historical revisions remain pinned.')
    } else if (req.kind === 'module.create' || req.kind === 'module.update') {
      const cfg = req.payload as unknown as ModuleConfig
      summary = `${req.kind === 'module.create' ? 'Create' : 'Update'} module "${cfg.label ?? cfg.module_key}"`
      warnings.push('Publishing creates an immutable schema revision.')
    } else if (req.kind === 'forecast.save') {
      summary = 'Save immutable deterministic forecast run'
      approvalClass = 'self_confirm'
      warnings.push('Saves exact previewed assumptions and output snapshot.')
    } else if (req.kind === 'record.create') {
      summary = `Create record in module ${(req.payload.module_key as string) ?? 'unknown'}`
      approvalClass = 'self_confirm'
    } else if (req.kind === 'budget.update') {
      summary = `Update budget line ${String(req.payload.category_key ?? 'budget')}`
      warnings.push('Creates a new approved budget version upon independent review.')
    } else if (req.kind === 'actuals.replace') {
      summary = `Publish synthetic actuals snapshot (${String(req.payload.period ?? 'current')})`
      warnings.push('Replaces/publishes approved actuals snapshot upon independent review.')
    } else if (req.kind === 'workspace.unfreeze') {
      summary = 'Unfreeze workspace mutations'
      warnings.push('Requires independent authorized reviewer.')
    }

    const proposal: Proposal = {
      id,
      workspace_id: this.workspace.id,
      author_id: me.user.id,
      author_name: me.user.display_name,
      connection_id: null,
      connection_label: null,
      origin: 'manual',
      kind: req.kind,
      target_id: req.target_id,
      expected_target_version: req.expected_target_version,
      payload: req.payload,
      payload_hash: payloadHash,
      preview: {
        summary,
        before,
        after,
        warnings,
        affected_resource: req.target_id ?? req.kind,
      },
      review_policy_revision: 1,
      approval_class: approvalClass,
      required_role: 'reviewer',
      reason: req.reason,
      status: 'pending',
      version: 1,
      expires_at: new Date(Date.now() + 7 * 86400 * 1000).toISOString(),
      created_at: new Date().toISOString(),
    }

    this.proposals = [proposal, ...this.proposals]
    this.auditEvents = [
      {
        id: `aud-${Date.now()}`,
        workspace_id: this.workspace.id,
        actor_id: me.user.id,
        actor_name: me.user.display_name,
        connection_id: null,
        origin: 'manual',
        action: 'proposal.created',
        entity_type: 'proposal',
        entity_id: proposal.id,
        proposal_id: proposal.id,
        revision_before: null,
        revision_after: 1,
        correlation_id: createIdempotencyKey('corr'),
        redacted_diff: { kind: req.kind, status: 'pending' },
        outcome: 'success',
        created_at: proposal.created_at,
      },
      ...this.auditEvents,
    ]
    this.idempotencyResults.set(idemKey, proposal)
    this.emit('proposal.created', proposal.id, proposal.version)
    return proposal
  }

  decideProposal(proposalId: string, req: DecideProposalRequest): DecideProposalResponse {
    const me = this.getMe()
    const proposal = this.proposals.find((p) => p.id === proposalId)
    if (!proposal) {
      throw new ApiClientError(404, {
        code: 'NOT_FOUND',
        message: 'Proposal not found.',
        correlation_id: createIdempotencyKey('corr'),
      })
    }

    const allowed = proposal.approval_class === 'self_confirm'
      ? proposal.author_id === me.user.id && proposal.origin === 'manual'
      : me.scopes.includes('proposal:decide') && proposal.author_id !== me.user.id
    if (!allowed) {
      throw new ApiClientError(403, {
        code: 'FORBIDDEN_DECISION',
        message: 'This decision requires its assigned reviewer or original author session.',
        correlation_id: createIdempotencyKey('corr'),
      })
    }

    const idemKey = `decide:${me.user.id}:${proposalId}:${req.idempotency_key}`
    if (this.idempotencyResults.has(idemKey)) {
      return this.idempotencyResults.get(idemKey) as DecideProposalResponse
    }

    if (proposal.status !== 'pending') {
      throw new ApiClientError(409, {
        code: 'PROPOSAL_NOT_PENDING',
        message: `Proposal is already "${proposal.status}".`,
        correlation_id: createIdempotencyKey('corr'),
      })
    }

    if (proposal.payload_hash !== req.expected_payload_hash) {
      throw new ApiClientError(409, {
        code: 'PAYLOAD_HASH_MISMATCH',
        message: 'Payload hash mismatch; proposal intent must be re-verified.',
        correlation_id: createIdempotencyKey('corr'),
      })
    }

    if (req.decision === 'approve' && this.workspace.mutation_frozen && proposal.kind !== 'workspace.unfreeze') {
      throw new ApiClientError(409, {
        code: 'MUTATION_FROZEN',
        message: 'Workspace mutations are frozen. Unfreeze before executing proposals.',
        correlation_id: createIdempotencyKey('corr'),
      })
    }

    const now = new Date().toISOString()
    if (req.decision === 'reject') {
      proposal.status = 'rejected'
      proposal.version += 1
      proposal.decided_at = now
      proposal.decided_by_name = me.user.display_name
      proposal.decision_reason = req.reason

      this.auditEvents = [
        {
          id: `aud-${Date.now()}`,
          workspace_id: this.workspace.id,
          actor_id: me.user.id,
          actor_name: me.user.display_name,
          connection_id: null,
          origin: 'manual',
          action: 'proposal.rejected',
          entity_type: 'proposal',
          entity_id: proposal.id,
          proposal_id: proposal.id,
          revision_before: 1,
          revision_after: 2,
          correlation_id: createIdempotencyKey('corr'),
          redacted_diff: { kind: proposal.kind, decision: 'reject' },
          outcome: 'rejected',
          created_at: now,
        },
        ...this.auditEvents,
      ]
      this.emit('proposal.rejected', proposal.id, proposal.version)
      const res: DecideProposalResponse = {
        proposal_id: proposal.id,
        status: 'rejected',
        version: proposal.version,
        result_ref: null,
        committed_at: now,
      }
      this.idempotencyResults.set(idemKey, res)
      return res
    }

    // Atomic execution of exact normalized payload
    let resultRef: Record<string, unknown> = {}

    if (proposal.kind === 'policy.update' && proposal.target_id) {
      const pol = this.policies.find((p) => p.id === proposal.target_id)
      if (!pol || (proposal.expected_target_version !== null && pol.version !== proposal.expected_target_version)) {
        proposal.status = 'stale'
        proposal.version += 1
        this.emit('proposal.stale', proposal.id, proposal.version)
        throw new ApiClientError(409, {
          code: 'STALE_TARGET_VERSION',
          message: 'Target policy version changed after proposal was created.',
          correlation_id: createIdempotencyKey('corr'),
        })
      }
      pol.version += 1
      pol.active_revision_no += 1
      pol.definition = { ...pol.definition, ...proposal.payload }
      pol.updated_at = now
      resultRef = { policy_id: pol.id, new_version: pol.version }
      this.emit('policy.updated', pol.id, pol.version)
    } else if (proposal.kind === 'module.create') {
      const cfg = proposal.payload as unknown as ModuleConfig
      const newMod: ModuleDetail = {
        id: `mod-${Date.now().toString(36)}`,
        workspace_id: this.workspace.id,
        key: cfg.module_key,
        label: cfg.label,
        live_revision_id: `mrev-${Date.now().toString(36)}`,
        revision_no: 1,
        version: 1,
        active: true,
        record_count: 0,
        config_hash: deterministicHash(JSON.stringify(cfg)),
        applied_at: now,
        config: cfg,
      }
      this.modules = [...this.modules, newMod]
      resultRef = { module_id: newMod.id, module_key: newMod.key }
      this.emit('module.published', newMod.id, newMod.version)
    } else if (proposal.kind === 'record.create') {
      const modKey = String(proposal.payload.module_key ?? 'vendor_requests')
      const mod = this.modules.find((m) => m.key === modKey)
      if (mod) {
        const values = (proposal.payload.values as Record<string, string | number | boolean | null>) ?? {}
        const rec: ModuleRecord = {
          id: `rec-${Date.now().toString(36)}`,
          workspace_id: this.workspace.id,
          module_id: mod.id,
          module_key: mod.key,
          schema_revision_id: mod.live_revision_id,
          schema_revision_no: mod.revision_no,
          state: mod.config.workflow.initial,
          values,
          version: 1,
          created_by: proposal.author_name,
          updated_at: now,
          transitions: [],
        }
        this.records = [rec, ...this.records]
        mod.record_count = (mod.record_count ?? 0) + 1
        resultRef = { record_id: rec.id, module_key: mod.key }
        this.emit('record.updated', rec.id, rec.version)
      }
    } else if (proposal.kind === 'forecast.save') {
      const assumptions = proposal.payload.assumptions as ForecastPreviewRequest
      const preview = this.previewForecast(assumptions)
      const fc: ForecastRun = {
        id: `fc-${Date.now().toString(36)}`,
        workspace_id: this.workspace.id,
        actual_set_id: assumptions.source_snapshot_id,
        actual_hash: preview.source_snapshot_hash,
        assumptions,
        periods: preview.periods,
        depletion_month: preview.depletion_month,
        warnings: preview.warnings,
        input_hash: preview.input_hash,
        engine_version: preview.engine_version,
        currency: preview.currency,
        proposal_id: proposal.id,
        created_at: now,
      }
      this.forecasts = [fc, ...this.forecasts]
      resultRef = { id: fc.id, type: 'forecast', version: 1, forecast_run_id: fc.id }
      this.emit('forecast.saved', fc.id, 1)
    } else if (proposal.kind === 'budget.update') {
      const catKey = String(proposal.payload.category_key ?? 'cloud_infra')
      const planned = Number(proposal.payload.planned_amount ?? 0).toFixed(2)
      const period = String(proposal.payload.period ?? '2026-12-01')
      const existingRow = this.budgetVariance.rows.find(
        (r) => r.category_key === catKey && r.period === period,
      )
      if (existingRow) {
        const actualNum = Number(existingRow.actual_amount)
        const plannedNum = Number(planned)
        const diff = actualNum - plannedNum
        existingRow.planned_amount = planned
        existingRow.variance_amount = diff.toFixed(2)
        existingRow.variance_pct =
          plannedNum > 0 ? ((diff / plannedNum) * 100).toFixed(2) : null
      }
      if (this.budgetVariance.budget_version) {
        this.budgetVariance.budget_version.version_no += 1
      }
      resultRef = {
        id: this.budgetVariance.budget_version?.id ?? 'bver-1',
        type: 'budget',
        version: this.budgetVariance.budget_version?.version_no ?? 1,
      }
    } else if (proposal.kind === 'actuals.replace') {
      const period = String(proposal.payload.period ?? '2026-12-01')
      const catKey = String(proposal.payload.category_key ?? 'platform_fees')
      const kind = (proposal.payload.kind as 'inflow' | 'outflow') ?? 'inflow'
      const amount = Number(proposal.payload.amount ?? 0).toFixed(2)
      const act: ActualRow = {
        id: `act-${Date.now().toString(36)}`,
        period,
        category_key: catKey,
        category_label: catKey.replace(/_/g, ' '),
        kind,
        amount,
        currency: this.workspace.currency,
        external_ref: String(proposal.payload.external_ref ?? 'SYN-MANUAL'),
      }
      this.actuals = [...this.actuals, act]
      this.budgetVariance.actual_set_version = (this.budgetVariance.actual_set_version ?? 0) + 1
      resultRef = {
        id: act.id,
        type: 'actuals',
        version: this.budgetVariance.actual_set_version,
      }
    } else if (proposal.kind === 'workspace.unfreeze') {
      this.workspace.mutation_frozen = false
      this.workspace.status = 'ACTIVE'
      this.workspace.version += 1
      resultRef = { workspace_id: this.workspace.id, mutation_frozen: false }
    }

    proposal.status = 'executed'
    proposal.version += 1
    proposal.decided_at = now
    proposal.decided_by_name = me.user.display_name
    proposal.decision_reason = req.reason
    proposal.execution_result_ref = resultRef

    this.auditEvents = [
      {
        id: `aud-${Date.now()}`,
        workspace_id: this.workspace.id,
        actor_id: me.user.id,
        actor_name: me.user.display_name,
        connection_id: proposal.connection_id,
        origin: proposal.origin,
        action: 'proposal.executed',
        entity_type: proposal.kind.split('.')[0],
        entity_id: String(Object.values(resultRef)[0] ?? proposal.id),
        proposal_id: proposal.id,
        revision_before: proposal.expected_target_version,
        revision_after: (proposal.expected_target_version ?? 0) + 1,
        correlation_id: createIdempotencyKey('corr'),
        redacted_diff: { kind: proposal.kind, result_ref: resultRef },
        outcome: 'success',
        created_at: now,
      },
      ...this.auditEvents,
    ]
    this.emit('proposal.executed', proposal.id, proposal.version)

    const res: DecideProposalResponse = {
      proposal_id: proposal.id,
      status: 'executed',
      version: proposal.version,
      result_ref: resultRef,
      committed_at: now,
    }
    this.idempotencyResults.set(idemKey, res)
    return res
  }

  revokeConnection(connectionId: string): Connection {
    const me = this.getMe()
    if (me.role_key !== 'owner' && me.role_key !== 'finance_admin') {
      throw new ApiClientError(403, {
        code: 'FORBIDDEN_ROLE',
        message: 'Only workspace owners or finance admins can revoke connections.',
        correlation_id: createIdempotencyKey('corr'),
      })
    }
    const conn = this.connections.find((c) => c.id === connectionId)
    if (!conn) {
      throw new ApiClientError(404, {
        code: 'NOT_FOUND',
        message: 'Connection not found.',
        correlation_id: createIdempotencyKey('corr'),
      })
    }
    const now = new Date().toISOString()
    conn.status = 'revoked'
    conn.revoked_at = now
    // FR-016: pending assistant proposals from revoked connector are cancelled
    this.proposals.forEach((p) => {
      if (p.connection_id === connectionId && p.status === 'pending') {
        p.status = 'cancelled'
        p.version += 1
      }
    })
    this.auditEvents = [
      {
        id: `aud-${Date.now()}`,
        workspace_id: this.workspace.id,
        actor_id: me.user.id,
        actor_name: me.user.display_name,
        connection_id: conn.id,
        origin: 'manual',
        action: 'connection.revoked',
        entity_type: 'connection',
        entity_id: conn.id,
        proposal_id: null,
        revision_before: 1,
        revision_after: 2,
        correlation_id: createIdempotencyKey('corr'),
        redacted_diff: { client_label: conn.client_label, status: 'revoked' },
        outcome: 'success',
        created_at: now,
      },
      ...this.auditEvents,
    ]
    this.emit('connection.revoked', conn.id, 2)
    return { ...conn }
  }

  freezeWorkspace(reason: string): WorkspaceSummary {
    const me = this.getMe()
    if (me.role_key !== 'owner') {
      throw new ApiClientError(403, {
        code: 'FORBIDDEN_ROLE',
        message: 'Only workspace owner can freeze workspace mutations.',
        correlation_id: createIdempotencyKey('corr'),
      })
    }
    this.workspace.mutation_frozen = true
    this.workspace.status = 'FROZEN'
    this.workspace.version += 1
    this.auditEvents = [
      {
        id: `aud-${Date.now()}`,
        workspace_id: this.workspace.id,
        actor_id: me.user.id,
        actor_name: me.user.display_name,
        connection_id: null,
        origin: 'manual',
        action: 'workspace.frozen',
        entity_type: 'workspace',
        entity_id: this.workspace.id,
        proposal_id: null,
        revision_before: this.workspace.version - 1,
        revision_after: this.workspace.version,
        correlation_id: createIdempotencyKey('corr'),
        redacted_diff: { reason, mutation_frozen: true },
        outcome: 'success',
        created_at: new Date().toISOString(),
      },
      ...this.auditEvents,
    ]
    this.emit('workspace.frozen', this.workspace.id, this.workspace.version)
    return { ...this.workspace }
  }

  getHealth(): HealthStatus {
    return {
      api: 'ok',
      database: 'ok',
      realtime: 'connected',
      version: '0.1.0-dev-fixture',
      checked_at: new Date().toISOString(),
    }
  }

  getModuleSummaries(): ModuleSummary[] {
    return this.modules.map(({ config: _c, config_hash: _h, applied_at: _a, ...summary }) => summary)
  }
}

export const devFixtureStore = new DevFixtureStore()
