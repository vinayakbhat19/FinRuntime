import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  BarChart3,
  Blocks,
  ChevronDown,
  Link2,
  Link2Off,
  Lock,
  Plus,
  Scale,
  Settings,
  TrendingUp,
  Unlock,
} from 'lucide-react'
import { apiClient } from '@/api/client'
import type {
  DecideProposalResponse,
  ForecastPreviewRequest,
  ForecastPreviewResponse,
  ModuleConfig,
  Proposal,
} from '@/api/types'
import { DEFAULT_WORKSPACE_ID, useAuth } from '@/auth/AuthContext'
import { workspaceAccess, workspaceDestinations, type WorkspacePanel } from '@/components/workspaceNavigation'
import {
  Button,
  Card,
  CardHeader,
  EmptyState,
  InlineAlert,
  MetricTile,
  StatusBadge,
} from '@/design-system/primitives'
import { createIdempotencyKey, formatCurrency, formatDateTime, formatPercent } from '@/lib/format'
import { InlineProposalReview } from './InlineProposalReview'
import { AgentBranchHistory } from './AgentBranchHistory'
import { ApprovalQueueCard } from './ApprovalQueueCard'
import { ForecastFlowChart } from '@/features/analysis/ForecastFlowChart'
import { ModuleBuilderPage } from '@/features/modules/ModuleBuilderPage'
import { WorkspaceDetails } from '@/features/settings/SettingsPage'
import { WorkspaceDashboard } from '@/features/overview/WorkspaceDashboard'

function sectionForProposal(p: Proposal): WorkspacePanel {
  if (p.kind === 'budget.update' || p.kind === 'actuals.replace' || p.kind === 'forecast.save') {
    return 'budgets'
  }
  if (p.kind === 'workspace.unfreeze') return 'settings'
  return 'records'
}

const DEFAULT_FORECAST: ForecastPreviewRequest = {
  opening_cash: '1000000.00',
  monthly_cash_inflow: '200000.00',
  monthly_cash_outflow: '300000.00',
  inflow_growth_rate: '0.10',
  outflow_growth_rate: '0.00',
  horizon_months: 6,
  currency: 'INR',
  period_start: '2027-01-01',
  source_snapshot_id: null,
}

const NEW_MODULE_TEMPLATE: ModuleConfig = {
  format_version: 1,
  module_key: 'expense_claims',
  label: 'Expense Claims',
  description: 'Operational spend requests with threshold review.',
  fields: [
    { key: 'title', label: 'Title', type: 'text', required: true },
    { key: 'amount', label: 'Amount (INR)', type: 'money', currency: 'INR', required: true, min: '0.00' },
  ],
  rules: [
    {
      key: 'spend_review',
      when: { field: 'amount', op: 'gt', value: '10000.00' },
      action: { type: 'require_review', role: 'reviewer', message: 'Requires independent review.' },
    },
  ],
  workflow: { initial: 'draft', states: ['draft', 'submitted', 'pending_review', 'approved', 'rejected'] },
}

export function WorkspacePage() {
  const { ws, id: routeProposalId } = useParams<{ ws: string; id?: string }>()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const location = useLocation()
  const workspaceId = ws ?? DEFAULT_WORKSPACE_ID
  const { me } = useAuth()
  const queryClient = useQueryClient()
  const access = workspaceAccess(me)

  const focusedProposalId = routeProposalId ?? searchParams.get('review')

  const [openSections, setOpenSections] = useState<Record<WorkspacePanel, boolean>>({
    records: true,
    budgets: false,
    settings: false,
  })
  const destination = workspaceDestinations(access).find(({ id }) => location.hash === `#workspace-${id}`)
  const destinationId = destination?.id
  const destinationPanel = destination?.panel
  const destinationOpen = !destinationPanel || openSections[destinationPanel]

  useEffect(() => {
    if (destinationPanel) {
      setOpenSections((prev) => prev[destinationPanel] ? prev : { ...prev, [destinationPanel]: true })
    }
  }, [destinationPanel, location.key])

  useEffect(() => {
    if (destinationId && destinationOpen) {
      const target = document.getElementById(`workspace-${destinationId}`)
      target?.focus({ preventScroll: true })
      target?.scrollIntoView?.({ block: 'start' })
    }
  }, [destinationId, destinationOpen, location.key])
  const [selectedModuleKey, setSelectedModuleKey] = useState<string | null>(null)
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null)
  const [showModuleBuilder, setShowModuleBuilder] = useState(false)
  const [editingModuleKey, setEditingModuleKey] = useState<string | null>(null)
  useEffect(() => {
    if (!editingModuleKey) return
    const editor = document.getElementById('workspace-module-editor')
    editor?.focus({ preventScroll: true })
    editor?.scrollIntoView?.({ block: 'start' })
  }, [editingModuleKey])
  const [moduleDraft, setModuleDraft] = useState<ModuleConfig>(NEW_MODULE_TEMPLATE)
  const [moduleValidationError, setModuleValidationError] = useState<string | null>(null)
  const [showNewRecordForm, setShowNewRecordForm] = useState(false)
  const [recordFormValues, setRecordFormValues] = useState<Record<string, string>>({})
  const [editingPolicyId, setEditingPolicyId] = useState<string | null>(null)
  const [policyThreshold, setPolicyThreshold] = useState('')
  const [forecastInputs, setForecastInputs] = useState<ForecastPreviewRequest>(DEFAULT_FORECAST)
  const [forecastPreview, setForecastPreview] = useState<ForecastPreviewResponse | null>(null)
  const [selectedForecastId, setSelectedForecastId] = useState<string | null>(null)
  const [mcpClientLabel, setMcpClientLabel] = useState('Claude Desktop')
  const [freezeReason, setFreezeReason] = useState('Routine containment check')
  const [actionError, setActionError] = useState<string | null>(null)
  const [showBudgetEditor, setShowBudgetEditor] = useState(false)
  const [budgetForm, setBudgetForm] = useState({
    period: '2026-12-01',
    category_key: 'cloud_infra',
    planned_amount: '180000.00',
    reason: 'Manual budget allocation update',
  })
  const [showActualsForm, setShowActualsForm] = useState(false)
  const [actualsForm, setActualsForm] = useState({
    period: '2026-12-01',
    category_key: 'platform_fees',
    kind: 'inflow' as 'inflow' | 'outflow',
    amount: '640000.00',
    external_ref: 'SYN-2026-12-REV',
    reason: 'Publish synthetic actuals snapshot',
  })

  const { data: pendingProposals = [] } = useQuery({
    queryKey: ['pending-proposals', workspaceId],
    queryFn: () => apiClient.getPendingProposals(workspaceId),
    enabled: access.approvals,
  })

  const { data: deepLinkedProposal } = useQuery({
    queryKey: ['proposal', workspaceId, focusedProposalId],
    queryFn: () => apiClient.getProposal(workspaceId, focusedProposalId ?? ''),
    enabled: Boolean(focusedProposalId) && access.approvals,
  })

  const activeProposals = useMemo(() => {
    const map = new Map<string, Proposal>()
    pendingProposals.forEach((p) => map.set(p.id, p))
    if (deepLinkedProposal) map.set(deepLinkedProposal.id, deepLinkedProposal)
    return Array.from(map.values())
  }, [pendingProposals, deepLinkedProposal])

  const focusedProposal = activeProposals.find((proposal) => proposal.id === focusedProposalId)
  const reviewSection = focusedProposal ? sectionForProposal(focusedProposal) : null
  const reviewOpen = reviewSection !== null && openSections[reviewSection]

  useEffect(() => {
    if (reviewSection) setOpenSections((prev) => ({ ...prev, [reviewSection]: true }))
  }, [focusedProposalId, reviewSection])

  useEffect(() => {
    if (!focusedProposalId || !reviewOpen) return
    const card = document.getElementById(`review-${focusedProposalId}`)
    card?.focus({ preventScroll: true })
    card?.scrollIntoView?.({ block: 'start' })
  }, [focusedProposalId, reviewOpen])

  // Section 1 data: Records & Rules
  const { data: modules = [] } = useQuery({
    queryKey: ['modules', workspaceId],
    queryFn: () => apiClient.getModules(workspaceId),
    enabled: access.modules && openSections.records,
  })

  const activeModuleKey = selectedModuleKey ?? modules[0]?.key ?? null

  const { data: activeModule } = useQuery({
    queryKey: ['module', workspaceId, activeModuleKey],
    queryFn: () => apiClient.getModule(workspaceId, activeModuleKey ?? ''),
    enabled: Boolean(activeModuleKey) && access.modules && openSections.records,
  })

  const { data: moduleRecords = [] } = useQuery({
    queryKey: ['records', workspaceId, activeModuleKey],
    queryFn: () => apiClient.getModuleRecords(workspaceId, activeModuleKey ?? ''),
    enabled: Boolean(activeModuleKey) && access.records && openSections.records,
  })

  const { data: selectedRecord } = useQuery({
    queryKey: ['record', workspaceId, selectedRecordId],
    queryFn: () => apiClient.getRecord(workspaceId, selectedRecordId ?? ''),
    enabled: Boolean(selectedRecordId) && access.records && openSections.records,
  })

  const { data: policies = [] } = useQuery({
    queryKey: ['policies', workspaceId],
    queryFn: () => apiClient.getPolicies(workspaceId),
    enabled: access.policies && openSections.records,
  })

  // Section 2 data: Budgets & Forecasts (loaded on demand when opened)
  const { data: overview } = useQuery({
    queryKey: ['overview', workspaceId],
    queryFn: () => apiClient.getOverview(workspaceId),
    enabled: access.overview && openSections.budgets,
  })

  const { data: variance } = useQuery({
    queryKey: ['budget-variance', workspaceId],
    queryFn: () => apiClient.getBudgetVariance(workspaceId),
    enabled: access.budgets && openSections.budgets,
  })

  const { data: forecasts = [] } = useQuery({
    queryKey: ['forecasts', workspaceId],
    queryFn: () => apiClient.getForecasts(workspaceId),
    enabled: access.forecasts && openSections.budgets,
  })

  const { data: selectedForecast } = useQuery({
    queryKey: ['forecast', workspaceId, selectedForecastId],
    queryFn: () => apiClient.getForecast(workspaceId, selectedForecastId ?? ''),
    enabled: Boolean(selectedForecastId) && access.forecasts && openSections.budgets,
  })

  // Section 3 data: Workspace Settings (loaded on demand when opened)
  const { data: connections = [] } = useQuery({
    queryKey: ['connections', workspaceId],
    queryFn: () => apiClient.getConnections(workspaceId),
    enabled: access.connections && openSections.settings,
  })

  const { data: auditEvents = [] } = useQuery({
    queryKey: ['audit', workspaceId],
    queryFn: () => apiClient.getAuditEvents(workspaceId),
    enabled: access.activity && openSections.settings,
  })

  const { data: allProposals = [] } = useQuery({
    queryKey: ['proposals', workspaceId],
    queryFn: () => apiClient.getProposals(workspaceId),
    enabled: access.approvals && openSections.settings,
  })

  const { data: capabilities } = useQuery({
    queryKey: ['capabilities', workspaceId],
    queryFn: () => apiClient.getCapabilities(workspaceId),
    enabled: openSections.settings,
  })

  // Mutations
  const proposeModuleMutation = useMutation({
    mutationFn: async () => {
      const check = await apiClient.validateModuleModel(workspaceId, moduleDraft)
      if (!check.valid) {
        throw new Error(check.errors.map((e) => `${e.path}: ${e.message}`).join('; '))
      }
      return apiClient.createProposal(workspaceId, {
        kind: 'module.create',
        target_id: null,
        expected_target_version: null,
        payload: moduleDraft as unknown as Record<string, unknown>,
        reason: `Create module ${moduleDraft.label}`,
        idempotency_key: createIdempotencyKey('ws-mod'),
      })
    },
    onSuccess: (p) => {
      setModuleValidationError(null)
      setShowModuleBuilder(false)
      setSearchParams({ review: p.id })
      queryClient.invalidateQueries({ queryKey: ['pending-proposals', workspaceId] })
    },
    onError: (err) => {
      setModuleValidationError(err instanceof Error ? err.message : 'Validation failed.')
    },
  })

  const proposeRecordMutation = useMutation({
    mutationFn: () =>
      apiClient.createProposal(workspaceId, {
        kind: 'record.create',
        target_id: activeModule?.id ?? null,
        expected_target_version: activeModule?.version ?? null,
        payload: {
          module_key: activeModuleKey,
          module_id: activeModule?.id,
          schema_revision_id: activeModule?.live_revision_id,
          values: recordFormValues,
        },
        reason: `Create ${activeModule?.label ?? 'module'} record`,
        idempotency_key: createIdempotencyKey('ws-rec'),
      }),
    onSuccess: (p) => {
      setShowNewRecordForm(false)
      setRecordFormValues({})
      setSearchParams({ review: p.id })
      queryClient.invalidateQueries({ queryKey: ['pending-proposals', workspaceId] })
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Record proposal failed.'),
  })

  const submitRecordMutation = useMutation({
    mutationFn: (recordId: string) =>
      apiClient.createProposal(workspaceId, {
        kind: 'record.transition',
        target_id: recordId,
        expected_target_version: selectedRecord?.version ?? 1,
        payload: { transition: 'submit' },
        reason: 'Submit record for policy review',
        idempotency_key: createIdempotencyKey('ws-sub'),
      }),
    onSuccess: (p) => {
      setSearchParams({ review: p.id })
      queryClient.invalidateQueries({ queryKey: ['pending-proposals', workspaceId] })
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Submit proposal failed.'),
  })

  const proposePolicyMutation = useMutation({
    mutationFn: (polId: string) => {
      const pol = policies.find((x) => x.id === polId)
      return apiClient.createProposal(workspaceId, {
        kind: 'policy.update',
        target_id: polId,
        expected_target_version: pol?.version ?? 1,
        payload: {
          threshold: policyThreshold,
          currency: pol?.definition.currency ?? 'INR',
          required_role: pol?.definition.required_role ?? 'reviewer',
        },
        reason: 'Update review threshold',
        idempotency_key: createIdempotencyKey('ws-pol'),
      })
    },
    onSuccess: (p) => {
      setEditingPolicyId(null)
      setSearchParams({ review: p.id })
      queryClient.invalidateQueries({ queryKey: ['pending-proposals', workspaceId] })
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Policy proposal failed.'),
  })

  const previewForecastMutation = useMutation({
    mutationFn: () => apiClient.previewForecast(workspaceId, forecastInputs),
    onSuccess: (res) => {
      setActionError(null)
      setForecastPreview(res)
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Forecast preview failed.'),
  })

  const saveForecastMutation = useMutation({
    mutationFn: () =>
      apiClient.createProposal(workspaceId, {
        kind: 'forecast.save',
        target_id: null,
        expected_target_version: null,
        payload: {
          assumptions: forecastPreview?.inputs ?? forecastInputs,
          preview_hash: forecastPreview?.preview_hash ?? null,
          engine_version: forecastPreview?.engine_version ?? null,
        },
        reason: 'Save deterministic forecast run',
        idempotency_key: createIdempotencyKey('ws-fc'),
      }),
    onSuccess: (p) => {
      setSearchParams({ review: p.id })
      queryClient.invalidateQueries({ queryKey: ['pending-proposals', workspaceId] })
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Forecast save failed.'),
  })

  const proposeBudgetMutation = useMutation({
    mutationFn: () =>
      apiClient.createProposal(workspaceId, {
        kind: 'budget.update',
        target_id: variance?.budget_version?.id ?? null,
        expected_target_version: variance?.budget_version?.version_no ?? null,
        payload: {
          period: budgetForm.period,
          category_key: budgetForm.category_key,
          planned_amount: budgetForm.planned_amount,
          currency: me?.workspace.currency ?? 'INR',
        },
        reason: budgetForm.reason.trim() || 'Manual budget update',
        idempotency_key: createIdempotencyKey('ws-bud'),
      }),
    onSuccess: (p) => {
      setShowBudgetEditor(false)
      setSearchParams({ review: p.id })
      queryClient.invalidateQueries({ queryKey: ['pending-proposals', workspaceId] })
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Budget proposal failed.'),
  })

  const proposeActualsMutation = useMutation({
    mutationFn: () =>
      apiClient.createProposal(workspaceId, {
        kind: 'actuals.replace',
        target_id: null,
        expected_target_version: null,
        payload: {
          period: actualsForm.period,
          category_key: actualsForm.category_key,
          kind: actualsForm.kind,
          amount: actualsForm.amount,
          external_ref: actualsForm.external_ref,
          currency: me?.workspace.currency ?? 'INR',
        },
        reason: actualsForm.reason.trim() || 'Publish synthetic actuals',
        idempotency_key: createIdempotencyKey('ws-act'),
      }),
    onSuccess: (p) => {
      setShowActualsForm(false)
      setSearchParams({ review: p.id })
      queryClient.invalidateQueries({ queryKey: ['pending-proposals', workspaceId] })
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Actuals proposal failed.'),
  })

  const createConnectionMutation = useMutation({
    mutationFn: () =>
      apiClient.createConnection(workspaceId, {
        client_label: mcpClientLabel.trim() || 'Claude Desktop',
        scopes: ['financial:read', 'analytics:read', 'modules:read', 'records:read', 'policy:read', 'module:propose', 'record:propose', 'policy:propose', 'forecast:propose'],
        expires_in_days: 30,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['connections', workspaceId] }),
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Could not create grant.'),
  })

  const revokeConnectionMutation = useMutation({
    mutationFn: (id: string) => apiClient.revokeConnection(workspaceId, id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['connections', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['pending-proposals', workspaceId] })
    },
  })

  const freezeMutation = useMutation({
    mutationFn: () => apiClient.freezeWorkspace(workspaceId, freezeReason),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['me', workspaceId] }),
  })

  const unfreezeMutation = useMutation({
    mutationFn: () =>
      apiClient.createProposal(workspaceId, {
        kind: 'workspace.unfreeze',
        target_id: workspaceId,
        expected_target_version: me?.workspace.version ?? 1,
        payload: { action: 'unfreeze' },
        reason: 'Resume workspace mutations',
        idempotency_key: createIdempotencyKey('ws-unfreeze'),
      }),
    onSuccess: (p) => {
      setSearchParams({ review: p.id })
      queryClient.invalidateQueries({ queryKey: ['pending-proposals', workspaceId] })
    },
  })

  const handleOpenResult = (res: DecideProposalResponse, proposal: Proposal) => {
    const resultId = (res.result_ref?.id as string | undefined) ?? (res.result_ref?.forecast_run_id as string | undefined)
    if (proposal.kind === 'forecast.save' && resultId) {
      setOpenSections((prev) => ({ ...prev, budgets: true }))
      setSelectedForecastId(resultId)
    } else if (proposal.kind === 'module.create' || proposal.kind === 'module.update') {
      setOpenSections((prev) => ({ ...prev, records: true }))
      if (typeof proposal.payload.module_key === 'string') {
        setSelectedModuleKey(proposal.payload.module_key)
      }
    } else if (proposal.kind === 'record.create' && resultId) {
      setOpenSections((prev) => ({ ...prev, records: true }))
      setSelectedRecordId(resultId)
    }
  }

  const toggleSection = (key: WorkspacePanel) =>
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }))

  const openSection = (section: WorkspacePanel) => {
    setOpenSections((prev) => ({ ...prev, [section]: true }))
    document.getElementById(`workspace-${section}`)?.scrollIntoView?.({ block: 'start' })
  }

  const closeReview = () => {
    if (routeProposalId) navigate(`/app/${workspaceId}/overview`, { replace: true })
    else setSearchParams({}, { replace: true })
  }

  const renderReview = (section: WorkspacePanel) => reviewSection === section && focusedProposal && (
    <InlineProposalReview
      key={focusedProposal.id}
      workspaceId={workspaceId}
      proposal={focusedProposal}
      me={me}
      highlighted
      onOpenResult={handleOpenResult}
      onClose={closeReview}
    />
  )

  return (
    <div className="space-y-6">
      <section id="workspace-overview" tabIndex={-1}
        className="scroll-mt-6 rounded-2xl border border-[#d5e3d9] bg-[#e8f1e9] px-4 py-5 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="type-h2 break-words text-[#173a2d]">{me?.workspace.name ?? 'Workspace'}</h1>
              {me?.workspace.mutation_frozen && <StatusBadge tone="danger">Frozen</StatusBadge>}
            </div>
            <p className="type-body text-[#405c50]">Manage records, rules, budgets, and forecasts here.</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {access.builder && (
              <Button variant="primary" size="sm"
                className="rounded-lg bg-[#154c3b] hover:bg-[#113b2e]"
                onClick={() => {
                  openSection('records')
                  setEditingModuleKey(null)
                  setShowModuleBuilder(true)
                }}>
                <Plus className="h-4 w-4" />
                {modules.length === 0 ? 'Create your first module' : 'New module'}
              </Button>
            )}
            {access.forecasts && (
              <Button variant="secondary" size="sm" className="rounded-lg" onClick={() => openSection('budgets')}>
                <TrendingUp className="h-4 w-4" /> Run forecast
              </Button>
            )}
            {access.connections && (
              <Button variant="secondary" size="sm" className="rounded-lg" onClick={() => openSection('settings')}>
                <Link2 className="h-4 w-4" /> Connect Claude
              </Button>
            )}
          </div>
        </div>
      </section>

      <WorkspaceDashboard workspaceId={workspaceId} me={me} pendingProposals={pendingProposals} />

      {actionError && (
        <InlineAlert tone="danger" title="Action failed">
          {actionError}
        </InlineAlert>
      )}

      {access.approvals && (
        <div id="workspace-reviews" tabIndex={-1} className="scroll-mt-6">
          <ApprovalQueueCard
            workspaceId={workspaceId}
            proposals={activeProposals}
            me={me}
            focusedProposalId={focusedProposalId}
          />
        </div>
      )}

      {/* SECTION 1: Records and rules */}
      {(access.modules || access.records || access.policies) && (
        <Card id="workspace-records" tabIndex={-1} className="scroll-mt-6">
          <button
            type="button"
            onClick={() => toggleSection('records')}
            className="flex w-full cursor-pointer items-center justify-between px-6 py-4 text-left"
          >
            <div className="flex items-center gap-3">
              <Blocks className="h-5 w-5 text-[#111315]" aria-hidden="true" />
              <div>
                <div className="type-h2 text-[#111315]">Records and rules</div>
                <div className="type-caption text-slate-500">
                  Modules, records, and threshold policies
                </div>
              </div>
            </div>
            <ChevronDown
              className={`h-5 w-5 text-slate-500 transition-transform ${openSections.records ? 'rotate-180' : ''
                }`}
            />
          </button>

          {openSections.records && (
            <div className="space-y-6 border-t border-slate-100 p-6">
              {renderReview('records')}

              {/* Inline Module Builder */}
              {showModuleBuilder && access.builder && (
                <Card className="border-slate-300 bg-[#F7F8FA] p-5">
                  <div className="flex items-center justify-between pb-3">
                    <h3 className="type-body font-semibold text-[#111315]">New Module Proposal</h3>
                    <Button variant="ghost" size="sm" onClick={() => setShowModuleBuilder(false)}>
                      Cancel
                    </Button>
                  </div>
                  {moduleValidationError && (
                    <InlineAlert tone="danger" title="Validation error" className="mb-3">
                      {moduleValidationError}
                    </InlineAlert>
                  )}
                  <div className="grid grid-cols-12 gap-4">
                    <label className="col-span-12 space-y-1 sm:col-span-6">
                      <span className="type-caption font-medium text-slate-700">Module key</span>
                      <input
                        type="text"
                        value={moduleDraft.module_key}
                        onChange={(e) =>
                          setModuleDraft({ ...moduleDraft, module_key: e.target.value })
                        }
                        className="type-body w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono"
                      />
                    </label>
                    <label className="col-span-12 space-y-1 sm:col-span-6">
                      <span className="type-caption font-medium text-slate-700">Label</span>
                      <input
                        type="text"
                        value={moduleDraft.label}
                        onChange={(e) => setModuleDraft({ ...moduleDraft, label: e.target.value })}
                        className="type-body w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5"
                      />
                    </label>
                  </div>
                  <div className="mt-4 flex justify-end">
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={proposeModuleMutation.isPending}
                      onClick={() => proposeModuleMutation.mutate()}
                    >
                      {proposeModuleMutation.isPending ? 'Submitting…' : 'Propose module'}
                    </Button>
                  </div>
                </Card>
              )}

              {editingModuleKey && access.builder && (
                <div id="workspace-module-editor" tabIndex={-1} className="scroll-mt-6 space-y-3">
                  <div className="flex justify-end">
                    <Button variant="ghost" size="sm" onClick={() => setEditingModuleKey(null)}>
                      Close module editor
                    </Button>
                  </div>
                  <ModuleBuilderPage key={editingModuleKey} moduleKey={editingModuleKey}
                    onProposed={(proposal) => {
                      setEditingModuleKey(null)
                      setSearchParams({ review: proposal.id })
                      void queryClient.invalidateQueries({ queryKey: ['pending-proposals', workspaceId] })
                    }} />
                </div>
              )}

              {/* Modules + Records 12-Column Split */}
              {modules.length === 0 ? (
                <div id="workspace-modules" tabIndex={-1} className="scroll-mt-6">
                  <EmptyState
                    title="No approved modules yet"
                    description="Create your first module manually or via Claude MCP."
                    action={
                      access.builder && (
                        <Button variant="primary" size="sm" onClick={() => setShowModuleBuilder(true)}>
                          Create module
                        </Button>
                      )
                    }
                  />
                </div>
              ) : (
                <div className="grid grid-cols-12 gap-5">
                  {/* Left 4 cols: Approved Modules */}
                  <div id="workspace-modules" tabIndex={-1} className="scroll-mt-6 col-span-12 space-y-2 lg:col-span-4">
                    <div className="type-caption font-semibold text-slate-500">Approved modules</div>
                    {modules.map((mod) => (
                      <button
                        key={mod.id}
                        type="button"
                        onClick={() => {
                          setSelectedModuleKey(mod.key)
                          setSelectedRecordId(null)
                        }}
                        className={`flex w-full cursor-pointer items-center justify-between rounded-xl border px-4 py-3 text-left transition-colors ${activeModuleKey === mod.key
                          ? 'border-[#111315] bg-slate-50 font-semibold'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                      >
                        <div>
                          <div className="type-body text-[#111315]">{mod.label}</div>
                          <div className="type-caption font-mono text-slate-500">
                            {mod.key} • rev {mod.revision_no}
                          </div>
                        </div>
                        <span className="type-caption font-mono text-slate-600">
                          {mod.record_count}
                        </span>
                      </button>
                    ))}
                  </div>

                  {/* Right 8 cols: Active Module Records */}
                  <div className="col-span-12 space-y-4 lg:col-span-8">
                    {activeModule && (
                      <Card className="p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
                          <div>
                            <div className="type-body font-semibold text-[#111315]">
                              {activeModule.label} records
                            </div>
                            <div className="type-caption text-slate-500">
                              Schema rev {activeModule.revision_no}
                            </div>
                          </div>
                          {access.builder && !me?.workspace.mutation_frozen && (
                            <Button variant="secondary" size="sm" onClick={() => {
                              setShowModuleBuilder(false)
                              setEditingModuleKey(activeModule.key)
                            }}>
                              Edit module schema
                            </Button>
                          )}
                          {access.records && (
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() => setShowNewRecordForm((s) => !s)}
                            >
                              <Plus className="h-3.5 w-3.5" /> New record
                            </Button>
                          )}
                        </div>

                        {showNewRecordForm && (
                          <form
                            className="mb-4 grid grid-cols-12 gap-3 rounded-xl border border-slate-200 bg-[#F7F8FA] p-4"
                            onSubmit={(e) => {
                              e.preventDefault()
                              proposeRecordMutation.mutate()
                            }}
                          >
                            {activeModule.config.fields.map((field) => (
                              <label
                                key={field.key}
                                className={`col-span-12 space-y-1 ${field.type === 'long_text' ? '' : 'sm:col-span-6'
                                  }`}
                              >
                                <span className="type-caption font-medium text-slate-700">
                                  {field.label ?? field.key}
                                </span>
                                {field.type === 'select' ? (
                                  <select
                                    required={field.required}
                                    value={recordFormValues[field.key] ?? ''}
                                    onChange={(e) =>
                                      setRecordFormValues({
                                        ...recordFormValues,
                                        [field.key]: e.target.value,
                                      })
                                    }
                                    className="type-body w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5"
                                  >
                                    <option value="">Select…</option>
                                    {(field.options ?? []).map((opt) => (
                                      <option key={opt} value={opt}>
                                        {opt}
                                      </option>
                                    ))}
                                  </select>
                                ) : (
                                  <input
                                    type={field.type === 'date' ? 'date' : 'text'}
                                    required={field.required}
                                    value={recordFormValues[field.key] ?? ''}
                                    onChange={(e) =>
                                      setRecordFormValues({
                                        ...recordFormValues,
                                        [field.key]: e.target.value,
                                      })
                                    }
                                    className="type-body w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5"
                                  />
                                )}
                              </label>
                            ))}
                            <div className="col-span-12 flex justify-end gap-2">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => setShowNewRecordForm(false)}
                              >
                                Cancel
                              </Button>
                              <Button
                                type="submit"
                                variant="primary"
                                size="sm"
                                disabled={proposeRecordMutation.isPending}
                              >
                                Propose record
                              </Button>
                            </div>
                          </form>
                        )}

                        <div className="divide-y divide-slate-100">
                          {moduleRecords.length === 0 ? (
                            <div className="type-caption py-6 text-center text-slate-500">
                              No persisted records in this module yet.
                            </div>
                          ) : (
                            moduleRecords.map((rec) => (
                              <button
                                key={rec.id}
                                type="button"
                                onClick={() => setSelectedRecordId(rec.id)}
                                className="flex w-full cursor-pointer items-center justify-between gap-3 py-3 text-left hover:bg-slate-50"
                              >
                                <div>
                                  <div className="type-body font-medium text-[#111315]">
                                    {String(
                                      rec.values.title ??
                                      Object.values(rec.values)[0] ??
                                      rec.id,
                                    )}
                                  </div>
                                  <div className="type-caption font-mono text-slate-500">
                                    {rec.id} • v{rec.version}
                                  </div>
                                </div>
                                <StatusBadge
                                  tone={
                                    rec.state === 'approved'
                                      ? 'positive'
                                      : rec.state === 'rejected'
                                        ? 'danger'
                                        : 'warning'
                                  }
                                >
                                  {rec.state}
                                </StatusBadge>
                              </button>
                            ))
                          )}
                        </div>

                        {selectedRecord && (
                          <div className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-[#F7F8FA] p-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="type-body font-semibold text-[#111315]">
                                Record {selectedRecord.id}
                              </span>
                              {selectedRecord.state === 'draft' && (
                                <Button
                                  variant="primary"
                                  size="sm"
                                  disabled={submitRecordMutation.isPending}
                                  onClick={() => submitRecordMutation.mutate(selectedRecord.id)}
                                >
                                  Submit for review
                                </Button>
                              )}
                            </div>
                            <dl className="grid grid-cols-12 gap-2">
                              {Object.entries(selectedRecord.values).map(([k, v]) => (
                                <div key={k} className="col-span-6">
                                  <dt className="type-caption font-mono text-slate-500">{k}</dt>
                                  <dd className="type-caption font-medium text-[#111315]">
                                    {String(v ?? '—')}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          </div>
                        )}
                      </Card>
                    )}
                  </div>
                </div>
              )}

              {/* Policies List */}
              {access.policies && (
                <div id="workspace-policies" tabIndex={-1} className="scroll-mt-6 space-y-3 border-t border-slate-100 pt-4">
                  <div className="type-caption flex items-center gap-2 font-semibold text-slate-500">
                    <Scale className="h-4 w-4" /> Approved policies
                  </div>
                  {policies.length === 0 && <p className="type-caption text-slate-600">No approved policies yet.</p>}
                  <div className="grid grid-cols-12 gap-4">
                    {policies.map((pol) => (
                      <Card key={pol.id} className="col-span-12 p-4 md:col-span-6">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="type-body font-semibold text-[#111315]">{pol.label}</div>
                            <div className="type-caption font-mono text-slate-500">
                              Threshold:{' '}
                              {formatCurrency(
                                String(pol.definition.threshold ?? '0'),
                                String(pol.definition.currency ?? 'INR'),
                              )}{' '}
                              • v{pol.version}
                            </div>
                          </div>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setEditingPolicyId(pol.id)
                              setPolicyThreshold(String(pol.definition.threshold ?? '10000.00'))
                            }}
                          >
                            Propose edit
                          </Button>
                        </div>

                        {editingPolicyId === pol.id && (
                          <form
                            className="mt-3 flex items-center gap-2 border-t border-slate-100 pt-3"
                            onSubmit={(e) => {
                              e.preventDefault()
                              proposePolicyMutation.mutate(pol.id)
                            }}
                          >
                            <input
                              type="text"
                              value={policyThreshold}
                              onChange={(e) => setPolicyThreshold(e.target.value)}
                              className="type-body flex-1 rounded-xl border border-slate-200 px-3 py-1.5 font-mono"
                            />
                            <Button type="submit" variant="primary" size="sm">
                              Submit
                            </Button>
                          </form>
                        )}
                      </Card>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </Card>
      )}

      {/* SECTION 2: Budgets and forecasts (loaded on demand) */}
      {(access.budgets || access.forecasts) && (
        <Card id="workspace-budgets" tabIndex={-1} className="scroll-mt-6">
          <button
            type="button"
            onClick={() => toggleSection('budgets')}
            className="flex w-full cursor-pointer items-center justify-between px-6 py-4 text-left"
          >
            <div className="flex items-center gap-3">
              <BarChart3 className="h-5 w-5 text-[#111315]" aria-hidden="true" />
              <div>
                <div className="type-h2 text-[#111315]">Budgets and forecasts</div>
                <div className="type-caption text-slate-500">
                  Approved actuals, variance, and deterministic projections
                </div>
              </div>
            </div>
            <ChevronDown
              className={`h-5 w-5 text-slate-500 transition-transform ${openSections.budgets ? 'rotate-180' : ''
                }`}
            />
          </button>

          {openSections.budgets && (
            <div className="space-y-6 border-t border-slate-100 p-6">
              {renderReview('budgets')}

              {overview && (
                <div className="grid grid-cols-12 gap-4">
                  <div className="col-span-12 sm:col-span-4">
                    <MetricTile
                      label="Approved Cash"
                      value={formatCurrency(overview.opening_cash, overview.currency)}
                    />
                  </div>
                  <div className="col-span-12 sm:col-span-4">
                    <MetricTile
                      label="MTD Inflow"
                      value={formatCurrency(overview.mtd_inflow, overview.currency)}
                      tone="positive"
                    />
                  </div>
                  <div className="col-span-12 sm:col-span-4">
                    <MetricTile
                      label="MTD Outflow"
                      value={formatCurrency(overview.mtd_outflow, overview.currency)}
                    />
                  </div>
                </div>
              )}

              {/* Budget Variance Table + Manual Budget Editor & Synthetic Actuals Publication */}
              {variance && (
                <Card className="overflow-hidden">
                  <CardHeader
                    title="Budget vs Actual Variance"
                    subtitle={
                      variance.budget_version
                        ? `${variance.budget_version.name} (v${variance.budget_version.version_no})`
                        : 'No active budget version'
                    }
                    action={
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setShowActualsForm(false)
                            setShowBudgetEditor((s) => !s)
                          }}
                        >
                          Edit budget
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setShowBudgetEditor(false)
                            setShowActualsForm((s) => !s)
                          }}
                        >
                          Publish synthetic actuals
                        </Button>
                      </div>
                    }
                  />

                  {showBudgetEditor && (
                    <form
                      className="grid grid-cols-12 gap-3 border-b border-slate-100 bg-[#F7F8FA] p-4"
                      onSubmit={(e) => {
                        e.preventDefault()
                        proposeBudgetMutation.mutate()
                      }}
                    >
                      <label className="col-span-12 space-y-1 sm:col-span-3">
                        <span className="type-caption font-medium text-slate-600">Period</span>
                        <input
                          type="date"
                          required
                          value={budgetForm.period}
                          onChange={(e) => setBudgetForm({ ...budgetForm, period: e.target.value })}
                          className="type-caption w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono"
                        />
                      </label>
                      <label className="col-span-12 space-y-1 sm:col-span-3">
                        <span className="type-caption font-medium text-slate-600">Category</span>
                        <input
                          type="text"
                          required
                          value={budgetForm.category_key}
                          onChange={(e) =>
                            setBudgetForm({ ...budgetForm, category_key: e.target.value })
                          }
                          className="type-caption w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono"
                        />
                      </label>
                      <label className="col-span-12 space-y-1 sm:col-span-3">
                        <span className="type-caption font-medium text-slate-600">Planned (INR)</span>
                        <input
                          type="text"
                          required
                          value={budgetForm.planned_amount}
                          onChange={(e) =>
                            setBudgetForm({ ...budgetForm, planned_amount: e.target.value })
                          }
                          className="type-caption w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono"
                        />
                      </label>
                      <div className="col-span-12 flex items-end justify-end gap-2 sm:col-span-3">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setShowBudgetEditor(false)}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="submit"
                          variant="primary"
                          size="sm"
                          disabled={proposeBudgetMutation.isPending}
                        >
                          Propose budget
                        </Button>
                      </div>
                    </form>
                  )}

                  {showActualsForm && (
                    <form
                      className="grid grid-cols-12 gap-3 border-b border-slate-100 bg-[#F7F8FA] p-4"
                      onSubmit={(e) => {
                        e.preventDefault()
                        proposeActualsMutation.mutate()
                      }}
                    >
                      <label className="col-span-12 space-y-1 sm:col-span-3">
                        <span className="type-caption font-medium text-slate-600">Period</span>
                        <input
                          type="date"
                          required
                          value={actualsForm.period}
                          onChange={(e) =>
                            setActualsForm({ ...actualsForm, period: e.target.value })
                          }
                          className="type-caption w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono"
                        />
                      </label>
                      <label className="col-span-12 space-y-1 sm:col-span-3">
                        <span className="type-caption font-medium text-slate-600">Category</span>
                        <input
                          type="text"
                          required
                          value={actualsForm.category_key}
                          onChange={(e) =>
                            setActualsForm({ ...actualsForm, category_key: e.target.value })
                          }
                          className="type-caption w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono"
                        />
                      </label>
                      <label className="col-span-12 space-y-1 sm:col-span-2">
                        <span className="type-caption font-medium text-slate-600">Kind</span>
                        <select
                          value={actualsForm.kind}
                          onChange={(e) =>
                            setActualsForm({
                              ...actualsForm,
                              kind: e.target.value as 'inflow' | 'outflow',
                            })
                          }
                          className="type-caption w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5"
                        >
                          <option value="inflow">inflow</option>
                          <option value="outflow">outflow</option>
                        </select>
                      </label>
                      <label className="col-span-12 space-y-1 sm:col-span-2">
                        <span className="type-caption font-medium text-slate-600">Amount</span>
                        <input
                          type="text"
                          required
                          value={actualsForm.amount}
                          onChange={(e) =>
                            setActualsForm({ ...actualsForm, amount: e.target.value })
                          }
                          className="type-caption w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono"
                        />
                      </label>
                      <div className="col-span-12 flex items-end justify-end gap-2 sm:col-span-2">
                        <Button
                          type="submit"
                          variant="primary"
                          size="sm"
                          disabled={proposeActualsMutation.isPending}
                        >
                          Propose actuals
                        </Button>
                      </div>
                    </form>
                  )}
                  <div className="overflow-x-auto">
                    <table className="type-caption w-full border-collapse text-left">
                      <thead>
                        <tr className="border-b border-slate-100 bg-[#F7F8FA] text-slate-500 uppercase">
                          <th className="px-4 py-2.5 font-semibold">Category</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Planned</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Actual</th>
                          <th className="px-4 py-2.5 text-right font-semibold">Variance %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {variance.rows.map((r) => (
                          <tr key={`${r.period}-${r.category_key}`}>
                            <td className="px-4 py-2.5 font-medium text-[#111315]">
                              {r.category_label}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                              {formatCurrency(r.planned_amount, variance.currency)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                              {formatCurrency(r.actual_amount, variance.currency)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                              {formatPercent(r.variance_pct)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}

              {/* Inline Forecast Studio */}
              {access.forecasts && (
                <div id="workspace-forecasts" tabIndex={-1} className="scroll-mt-6 grid grid-cols-12 gap-5">
                  <Card className="col-span-12 p-5 lg:col-span-5">
                    <div className="type-body mb-3 font-semibold text-[#111315]">
                      Run Deterministic Forecast
                    </div>
                    <form
                      className="space-y-3"
                      onSubmit={(e) => {
                        e.preventDefault()
                        previewForecastMutation.mutate()
                      }}
                    >
                      <label className="block space-y-1">
                        <span className="type-caption text-slate-600">Opening cash (INR)</span>
                        <input
                          type="text"
                          value={forecastInputs.opening_cash}
                          onChange={(e) =>
                            setForecastInputs({ ...forecastInputs, opening_cash: e.target.value })
                          }
                          className="type-body w-full rounded-xl border border-slate-200 px-3 py-1.5 font-mono"
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-3">
                        <label className="block space-y-1">
                          <span className="type-caption text-slate-600">Monthly inflow</span>
                          <input
                            type="text"
                            value={forecastInputs.monthly_cash_inflow}
                            onChange={(e) =>
                              setForecastInputs({
                                ...forecastInputs,
                                monthly_cash_inflow: e.target.value,
                              })
                            }
                            className="type-body w-full rounded-xl border border-slate-200 px-3 py-1.5 font-mono"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="type-caption text-slate-600">Monthly outflow</span>
                          <input
                            type="text"
                            value={forecastInputs.monthly_cash_outflow}
                            onChange={(e) =>
                              setForecastInputs({
                                ...forecastInputs,
                                monthly_cash_outflow: e.target.value,
                              })
                            }
                            className="type-body w-full rounded-xl border border-slate-200 px-3 py-1.5 font-mono"
                          />
                        </label>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        {([
                          ['inflow_growth_rate', 'Monthly inflow growth (decimal)'],
                          ['outflow_growth_rate', 'Monthly outflow growth (decimal)'],
                        ] as const).map(([key, label]) => (
                          <label key={key} className="block space-y-1">
                            <span className="type-caption text-slate-600">{label}</span>
                            <input type="text" inputMode="decimal" value={forecastInputs[key]}
                              onChange={(e) => setForecastInputs({ ...forecastInputs, [key]: e.target.value })}
                              className="type-body w-full rounded-xl border border-slate-200 px-3 py-1.5 font-mono" />
                          </label>
                        ))}
                        <label className="block space-y-1">
                          <span className="type-caption text-slate-600">Horizon (months)</span>
                          <input type="number" min={1} max={12} required value={forecastInputs.horizon_months}
                            onChange={(e) => setForecastInputs({ ...forecastInputs, horizon_months: Number(e.target.value) })}
                            className="type-body w-full rounded-xl border border-slate-200 px-3 py-1.5 font-mono" />
                        </label>
                        <label className="block space-y-1">
                          <span className="type-caption text-slate-600">Start date</span>
                          <input type="date" required value={forecastInputs.period_start}
                            onChange={(e) => setForecastInputs({ ...forecastInputs, period_start: e.target.value })}
                            className="type-body w-full rounded-xl border border-slate-200 px-3 py-1.5 font-mono" />
                        </label>
                      </div>
                      <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        className="w-full rounded-full"
                        disabled={previewForecastMutation.isPending}
                      >
                        {previewForecastMutation.isPending ? 'Computing…' : 'Preview forecast'}
                      </Button>
                    </form>
                  </Card>

                  <Card className="col-span-12 p-5 lg:col-span-7">
                    {forecastPreview ? (
                      <div className="space-y-4">
                        <div className="flex items-center justify-between">
                          <StatusBadge tone="warning">
                            Unsaved preview • {forecastPreview.engine_version}
                          </StatusBadge>
                          <Button
                            variant="primary"
                            size="sm"
                            disabled={saveForecastMutation.isPending}
                            onClick={() => saveForecastMutation.mutate()}
                          >
                            Propose save
                          </Button>
                        </div>
                        <ForecastFlowChart
                          periods={forecastPreview.periods}
                          currency={forecastPreview.currency}
                          engineVersion={forecastPreview.engine_version}
                          depletionMonth={forecastPreview.depletion_month}
                        />
                      </div>
                    ) : selectedForecast ? (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="type-body font-semibold text-[#111315]">
                            Saved Forecast {selectedForecast.id}
                          </span>
                          <StatusBadge tone="positive">Saved</StatusBadge>
                        </div>
                        <div className="type-caption text-slate-500">
                          Engine {selectedForecast.engine_version} • Horizon{' '}
                          {selectedForecast.assumptions.horizon_months} months
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div className="type-body font-semibold text-[#111315]">
                          Saved forecast runs ({forecasts.length})
                        </div>
                        {forecasts.map((fc) => (
                          <button
                            key={fc.id}
                            type="button"
                            onClick={() => setSelectedForecastId(fc.id)}
                            className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-slate-200 px-3 py-2 text-left hover:bg-slate-50"
                          >
                            <span className="type-caption font-mono font-semibold">{fc.id}</span>
                            <span className="type-caption text-slate-500">
                              {fc.assumptions.horizon_months} mo • {formatDateTime(fc.created_at)}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </Card>
                </div>
              )}
            </div>
          )}
        </Card>
      )}

      {/* SECTION 3: Workspace settings (loaded on demand) */}
      <Card id="workspace-settings" tabIndex={-1} className="scroll-mt-6">
        <button
          type="button"
          onClick={() => toggleSection('settings')}
          className="flex w-full cursor-pointer items-center justify-between px-6 py-4 text-left"
        >
          <div className="flex items-center gap-3">
            <Settings className="h-5 w-5 text-[#111315]" aria-hidden="true" />
            <div>
              <div className="type-h2 text-[#111315]">Workspace settings</div>
              <div className="type-caption text-slate-500">
                Claude MCP setup, activity log, and workspace controls
              </div>
            </div>
          </div>
          <ChevronDown
            className={`h-5 w-5 text-slate-500 transition-transform ${openSections.settings ? 'rotate-180' : ''
              }`}
          />
        </button>

        {openSections.settings && (
          <div className="space-y-6 border-t border-slate-100 p-6">
            {renderReview('settings')}
            <WorkspaceDetails />

            {/* Claude / Remote MCP Connections */}
            {access.connections && (
              <Card id="workspace-claude" tabIndex={-1} className="scroll-mt-6 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
                  <div>
                    <div className="type-body font-semibold text-[#111315]">
                      Claude & Remote MCP Connections
                    </div>
                    <div className="type-caption text-slate-500">
                      Manual tools continue working when Claude is disconnected.
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={mcpClientLabel}
                      onChange={(e) => setMcpClientLabel(e.target.value)}
                      className="type-caption rounded-xl border border-slate-200 px-3 py-1.5"
                    />
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={createConnectionMutation.isPending}
                      onClick={() => createConnectionMutation.mutate()}
                    >
                      Connect Claude
                    </Button>
                  </div>
                </div>

                <div className="divide-y divide-slate-100">
                  {connections.map((conn) => (
                    <div key={conn.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div>
                        <div className="type-body flex items-center gap-2 font-medium text-[#111315]">
                          {conn.client_label}
                          <StatusBadge tone={conn.status === 'active' ? 'positive' : 'danger'}>
                            {conn.status}
                          </StatusBadge>
                        </div>
                        <div className="type-caption font-mono text-slate-500">
                          {conn.mcp_endpoint}
                        </div>
                      </div>
                      {conn.status === 'active' && (
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => revokeConnectionMutation.mutate(conn.id)}
                        >
                          <Link2Off className="h-3.5 w-3.5" /> Revoke
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              </Card>
            )}

            {/* Governance Freeze & Capabilities */}
            <div className="grid grid-cols-12 gap-5">
              {access.admin && (
                <Card id="workspace-controls" tabIndex={-1} className="scroll-mt-6 col-span-12 p-5 lg:col-span-6">
                  <div className="type-body font-semibold text-[#111315]">Containment</div>
                  {!me?.workspace.mutation_frozen ? (
                    <div className="mt-3 flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={freezeReason}
                        onChange={(e) => setFreezeReason(e.target.value)}
                        className="type-caption flex-1 rounded-xl border border-slate-200 px-3 py-1.5"
                      />
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => freezeMutation.mutate()}
                      >
                        <Lock className="h-3.5 w-3.5" /> Freeze mutations
                      </Button>
                    </div>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      className="mt-3"
                      onClick={() => unfreezeMutation.mutate()}
                    >
                      <Unlock className="h-3.5 w-3.5" /> Propose unfreeze
                    </Button>
                  )}
                </Card>
              )}

              {capabilities && (
                <Card className="col-span-12 p-5 lg:col-span-6">
                  <div className="type-body font-semibold text-[#111315]">Workspace Limits</div>
                  <div className="type-caption mt-2 space-y-1 font-mono text-slate-600">
                    <div>Max fields/module: {capabilities.max_fields_per_module}</div>
                    <div>Max forecast horizon: {capabilities.max_forecast_horizon_months} mo</div>
                  </div>
                </Card>
              )}
            </div>

            {/* Agent & MCP Branch History */}
            {(access.activity || access.approvals) && (
              <div id="workspace-activity" tabIndex={-1} className="scroll-mt-6 space-y-3">
                <div className="type-body flex items-center gap-2 font-semibold text-[#111315]">
                  <Activity className="h-4 w-4" /> Agent & MCP Change Branches
                </div>
                <AgentBranchHistory
                  workspaceName={me?.workspace.name ?? 'Workspace'}
                  proposals={allProposals}
                  auditEvents={auditEvents}
                  onOpenProposal={(pid) => {
                    const found = allProposals.find((x) => x.id === pid)
                    if (found) {
                      setOpenSections((prev) => ({ ...prev, [sectionForProposal(found)]: true }))
                      setSearchParams({ review: found.id })
                    }
                  }}
                />
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  )
}
