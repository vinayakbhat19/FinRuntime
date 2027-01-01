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
  WorkspaceSummary,
} from './types'
import { ApiClientError, devFixtureStore } from './devFixtures'
import { createIdempotencyKey } from '@/lib/format'
import {
  forecastInput, mapAudit, mapCapabilities, mapConnection, mapForecast, mapForecastRun, mapMe,
  mapModule, mapPolicy, mapProposal, mapRecord, mapVariance, mapWorkspace, titleCase, wireModule,
  wireProposal, type Page, type Wire,
} from './liveContract'

export const IS_DEV_FIXTURES_ENABLED =
  import.meta.env.MODE !== 'production' &&
  (import.meta.env.VITE_USE_DEV_FIXTURES ?? (import.meta.env.MODE === 'test' ? 'true' : 'false')) === 'true'

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  })

  if (!res.ok) {
    let payload: ApiErrorPayload
    try {
      payload = (await res.json()) as ApiErrorPayload
    } catch {
      payload = {
        code: `HTTP_${res.status}`,
        message: res.statusText || 'Request failed',
        correlation_id: createIdempotencyKey('corr'),
      }
    }
    throw new ApiClientError(res.status, payload)
  }

  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

function workspacePath(workspaceId: string) {
  return `/api/v1/workspaces/${encodeURIComponent(workspaceId)}`
}

async function list<T>(path: string): Promise<T[]> {
  const items: T[] = []
  let cursor: string | null = null
  do {
    const page: Page<T> = await requestJson<Page<T>>(
      cursor ? `${path}?cursor=${encodeURIComponent(cursor)}` : path,
    )
    items.push(...page.items)
    cursor = page.next_cursor
  } while (cursor)
  return items
}

export const apiClient = {
  getSession: () => requestJson<Wire['BrowserSession']>('/api/v1/auth/session'),

  async getWorkspaces(): Promise<WorkspaceSummary[]> {
    return (await list<Wire['Workspace']>('/api/v1/workspaces')).map(mapWorkspace)
  },

  async createWorkspace(body: Wire['WorkspaceCreate']): Promise<WorkspaceSummary> {
    return mapWorkspace(await requestJson<Wire['Workspace']>('/api/v1/workspaces', {
      method: 'POST', body: JSON.stringify(body),
    }))
  },

  logout: () => requestJson<void>('/api/v1/auth/logout', { method: 'POST' }),

  getEvents: (workspaceId: string, after: number) =>
    requestJson<Wire['Page_WorkspaceEvent_']>(`${workspacePath(workspaceId)}/events?after=${after}`),

  async getMe(workspaceId: string): Promise<MeResponse> {
    if (IS_DEV_FIXTURES_ENABLED) return devFixtureStore.getMe()
    return mapMe(await requestJson<Wire['Membership']>(`${workspacePath(workspaceId)}/me`))
  },

  async getCapabilities(workspaceId: string): Promise<CapabilitiesResponse> {
    if (IS_DEV_FIXTURES_ENABLED) return devFixtureStore.capabilities
    return mapCapabilities(await requestJson<Wire['Capabilities']>(`${workspacePath(workspaceId)}/capabilities`))
  },

  async getOverview(workspaceId: string): Promise<OverviewResponse> {
    if (IS_DEV_FIXTURES_ENABLED) return devFixtureStore.getOverview()
    const row = await requestJson<Wire['Overview']>(`${workspacePath(workspaceId)}/overview`)
    return {
      ...row, workspace_id: workspaceId, as_of: row.snapshot?.as_of,
      actual_set_version: row.snapshot?.version ?? null, budget_version_no: row.budget_version ?? undefined,
    }
  },

  async getActuals(workspaceId: string): Promise<ActualRow[]> {
    if (IS_DEV_FIXTURES_ENABLED) return [...devFixtureStore.actuals]
    const rows = await list<Wire['ApprovedActual']>(`${workspacePath(workspaceId)}/actuals`)
    return rows.sort((a, b) => a.period.localeCompare(b.period)).map((entry) => ({
      ...entry, category_label: titleCase(entry.category_key), external_ref: null,
    }))
  },

  async getBudgetVariance(workspaceId: string): Promise<BudgetVarianceResponse> {
    if (IS_DEV_FIXTURES_ENABLED) return devFixtureStore.budgetVariance
    const [variance, budget] = await Promise.all([
      requestJson<Wire['VarianceReport']>(`${workspacePath(workspaceId)}/budgets/variance`),
      requestJson<Wire['BudgetVersion'] | null>(`${workspacePath(workspaceId)}/budgets`),
    ])
    return mapVariance(variance, budget, workspaceId)
  },

  async previewForecast(
    workspaceId: string,
    body: ForecastPreviewRequest,
  ): Promise<ForecastPreviewResponse> {
    if (IS_DEV_FIXTURES_ENABLED) return devFixtureStore.previewForecast(body)
    return mapForecast(await requestJson<Wire['ForecastPreview']>(
      `${workspacePath(workspaceId)}/analytics/forecast/preview`,
      { method: 'POST', body: JSON.stringify(forecastInput(body)) },
    ))
  },

  async getForecasts(workspaceId: string): Promise<ForecastRun[]> {
    if (IS_DEV_FIXTURES_ENABLED) return [...devFixtureStore.forecasts]
    return (await list<Wire['ForecastSaved']>(`${workspacePath(workspaceId)}/forecasts`))
      .map((row) => mapForecastRun(row, workspaceId))
  },

  async getForecast(workspaceId: string, forecastId: string): Promise<ForecastRun> {
    if (IS_DEV_FIXTURES_ENABLED) {
      const found = devFixtureStore.forecasts.find((f) => f.id === forecastId)
      if (!found) {
        throw new ApiClientError(404, {
          code: 'NOT_FOUND',
          message: 'Forecast run not found.',
          correlation_id: createIdempotencyKey('corr'),
        })
      }
      return found
    }
    return mapForecastRun(await requestJson<Wire['ForecastSaved']>(
      `${workspacePath(workspaceId)}/forecasts/${encodeURIComponent(forecastId)}`), workspaceId)
  },

  async getModules(workspaceId: string): Promise<ModuleSummary[]> {
    if (IS_DEV_FIXTURES_ENABLED) return devFixtureStore.getModuleSummaries()
    return (await list<Wire['ModuleDetail']>(`${workspacePath(workspaceId)}/modules`))
      .map((row) => mapModule(row, workspaceId))
  },

  async getModule(workspaceId: string, moduleIdOrKey: string): Promise<ModuleDetail> {
    if (IS_DEV_FIXTURES_ENABLED) {
      const found = devFixtureStore.modules.find(
        (m) => m.id === moduleIdOrKey || m.key === moduleIdOrKey,
      )
      if (!found) {
        throw new ApiClientError(404, {
          code: 'NOT_FOUND',
          message: 'Module not found.',
          correlation_id: createIdempotencyKey('corr'),
        })
      }
      return found
    }
    if (/^[0-9a-f-]{36}$/i.test(moduleIdOrKey)) {
      return mapModule(await requestJson<Wire['ModuleDetail']>(
        `${workspacePath(workspaceId)}/modules/${moduleIdOrKey}`), workspaceId)
    }
    const rows = await list<Wire['ModuleDetail']>(`${workspacePath(workspaceId)}/modules`)
    const found = rows.find((row) => row.key === moduleIdOrKey)
    if (!found) throw new ApiClientError(404, {
      code: 'module_not_found', message: 'Module not found.', correlation_id: '',
    })
    return mapModule(found, workspaceId)
  },

  async validateModuleModel(
    workspaceId: string,
    config: ModuleConfig,
  ): Promise<{ valid: boolean; errors: Array<{ path: string; message: string }> }> {
    if (IS_DEV_FIXTURES_ENABLED) return devFixtureStore.validateModuleConfig(config)
    try {
      await requestJson<Wire['ModuleConfig']>(`${workspacePath(workspaceId)}/models/validate`, {
        method: 'POST', body: JSON.stringify(wireModule(config)),
      })
      return { valid: true, errors: [] }
    } catch (error) {
      if (!(error instanceof ApiClientError) || error.status !== 422) throw error
      return { valid: false, errors: [{ path: error.field_path ?? 'model', message: error.message }] }
    }
  },

  async getModuleRecords(workspaceId: string, moduleKey: string): Promise<ModuleRecord[]> {
    if (IS_DEV_FIXTURES_ENABLED) {
      return devFixtureStore.records.filter((r) => r.module_key === moduleKey)
    }
    const module = await apiClient.getModule(workspaceId, moduleKey)
    return (await list<Wire['RecordDetail']>(`${workspacePath(workspaceId)}/modules/${module.id}/records`))
      .map((row) => mapRecord(row, workspaceId, module.key))
  },

  async getRecord(workspaceId: string, recordId: string): Promise<ModuleRecord> {
    if (IS_DEV_FIXTURES_ENABLED) {
      const found = devFixtureStore.records.find((r) => r.id === recordId)
      if (!found) {
        throw new ApiClientError(404, {
          code: 'NOT_FOUND',
          message: 'Record not found.',
          correlation_id: createIdempotencyKey('corr'),
        })
      }
      return found
    }
    const row = await requestJson<Wire['RecordDetail']>(
      `${workspacePath(workspaceId)}/records/${encodeURIComponent(recordId)}`)
    const module = await apiClient.getModule(workspaceId, row.module_id)
    return mapRecord(row, workspaceId, module.key)
  },

  async getPolicies(workspaceId: string): Promise<PolicySummary[]> {
    if (IS_DEV_FIXTURES_ENABLED) return [...devFixtureStore.policies]
    return (await list<Wire['PolicyDetail']>(`${workspacePath(workspaceId)}/policies`))
      .map((row) => mapPolicy(row, workspaceId))
  },

  async getProposals(workspaceId: string): Promise<Proposal[]> {
    if (IS_DEV_FIXTURES_ENABLED) return [...devFixtureStore.proposals]
    return (await list<Wire['Proposal']>(`${workspacePath(workspaceId)}/proposals`))
      .sort((a, b) => b.created_at.localeCompare(a.created_at)).map(mapProposal)
  },

  async getPendingProposals(workspaceId: string): Promise<Proposal[]> {
    if (IS_DEV_FIXTURES_ENABLED) {
      return devFixtureStore.proposals.filter((p) => p.status === 'pending')
    }
    return (await list<Wire['Proposal']>(`${workspacePath(workspaceId)}/proposals?status=pending`))
      .sort((a, b) => b.created_at.localeCompare(a.created_at)).map(mapProposal)
  },

  async getProposal(workspaceId: string, proposalId: string): Promise<Proposal> {
    if (IS_DEV_FIXTURES_ENABLED) {
      const found = devFixtureStore.proposals.find((p) => p.id === proposalId)
      if (!found) {
        throw new ApiClientError(404, {
          code: 'NOT_FOUND',
          message: 'Proposal not found.',
          correlation_id: createIdempotencyKey('corr'),
        })
      }
      return { ...found }
    }
    return mapProposal(await requestJson<Wire['Proposal']>(
      `${workspacePath(workspaceId)}/proposals/${encodeURIComponent(proposalId)}`))
  },

  async createProposal(workspaceId: string, body: CreateProposalRequest): Promise<Proposal> {
    if (IS_DEV_FIXTURES_ENABLED) return devFixtureStore.createProposal(body)
    return mapProposal(await requestJson<Wire['Proposal']>(`${workspacePath(workspaceId)}/proposals`, {
      method: 'POST', body: JSON.stringify(wireProposal(body, workspaceId)),
    }))
  },

  async decideProposal(
    workspaceId: string,
    proposalId: string,
    body: DecideProposalRequest,
  ): Promise<DecideProposalResponse> {
    if (IS_DEV_FIXTURES_ENABLED) return devFixtureStore.decideProposal(proposalId, body)
    const row = await requestJson<Wire['DecisionResult']>(
      `${workspacePath(workspaceId)}/proposals/${encodeURIComponent(proposalId)}/decision`,
      { method: 'POST', body: JSON.stringify(body) },
    )
    return { ...row, result_ref: row.result }
  },

  async getAuditEvents(workspaceId: string): Promise<AuditEvent[]> {
    if (IS_DEV_FIXTURES_ENABLED) return [...devFixtureStore.auditEvents]
    return (await list<Wire['AuditEvent']>(`${workspacePath(workspaceId)}/audit`))
      .sort((a, b) => b.created_at.localeCompare(a.created_at)).map((row) => mapAudit(row, workspaceId))
  },

  async getConnections(workspaceId: string): Promise<Connection[]> {
    if (IS_DEV_FIXTURES_ENABLED) return [...devFixtureStore.connections]
    return (await list<Wire['Connection']>(`${workspacePath(workspaceId)}/connections`)).map(mapConnection)
  },

  async createConnection(
    workspaceId: string,
    body: { client_label: string; scopes: string[]; expires_in_days?: number },
  ): Promise<Connection> {
    if (IS_DEV_FIXTURES_ENABLED) {
      const me = devFixtureStore.getMe()
      const conn: Connection = {
        id: `conn-${Date.now().toString(36)}`,
        workspace_id: workspaceId,
        user_id: me.user.id,
        client_label: body.client_label,
        mcp_endpoint: 'https://api.finruntime.local/mcp',
        scopes: body.scopes,
        status: 'active',
        auth_subject: `mcp_${Date.now().toString(36)}`,
        created_at: new Date().toISOString(),
        last_used_at: null,
        expires_at: new Date(Date.now() + (body.expires_in_days ?? 30) * 86400 * 1000).toISOString(),
        revoked_at: null,
      }
      devFixtureStore.connections = [conn, ...devFixtureStore.connections]
      return { ...conn }
    }
    return mapConnection(await requestJson<Wire['Connection']>(`${workspacePath(workspaceId)}/connections`, {
      method: 'POST',
      body: JSON.stringify(body),
    }))
  },

  async revokeConnection(workspaceId: string, connectionId: string): Promise<Connection> {
    if (IS_DEV_FIXTURES_ENABLED) return devFixtureStore.revokeConnection(connectionId)
    return mapConnection(await requestJson<Wire['Connection']>(
      `${workspacePath(workspaceId)}/connections/${encodeURIComponent(connectionId)}/revoke`,
      { method: 'POST', body: JSON.stringify({ reason: 'Owner requested connector revocation' }) },
    ))
  },

  async freezeWorkspace(workspaceId: string, reason: string): Promise<WorkspaceSummary> {
    if (IS_DEV_FIXTURES_ENABLED) return devFixtureStore.freezeWorkspace(reason)
    return mapWorkspace(await requestJson<Wire['Workspace']>(`${workspacePath(workspaceId)}/admin/freeze`, {
      method: 'POST', body: JSON.stringify({ reason }),
    }))
  },

  async getHealth(): Promise<HealthStatus> {
    if (IS_DEV_FIXTURES_ENABLED) return devFixtureStore.getHealth()
    const [api, ready] = await Promise.all([
      fetch('/healthz').then((result) => result.ok, () => false),
      fetch('/readyz').then((result) => result.ok, () => false),
    ])
    return { api: api ? 'ok' : 'down', database: ready ? 'ok' : 'down',
      realtime: 'polling' }
  },
}
