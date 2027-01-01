import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const workspace = 'a96c48a1-983b-42e2-bbe5-d67e23c74227'
const root = `/api/v1/workspaces/${workspace}`
const recordId = '189ec750-b081-44e5-836d-b02c90b5dcec'

beforeEach(() => {
  vi.resetModules()
  vi.stubEnv('VITE_USE_DEV_FIXTURES', 'false')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('live FinRuntime wire contract', () => {
  it('selects workspace IDs from the authenticated directory and follows page cursors', async () => {
    const first = { id: workspace, name: 'Live workspace', currency: 'INR', timezone: 'Asia/Kolkata',
      mutation_frozen: false, security_version: 3 }
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ items: [first], next_cursor: 'second/page' }))
      .mockResolvedValueOnce(Response.json({ items: [], next_cursor: null }))
    vi.stubGlobal('fetch', fetch)
    const { apiClient, IS_DEV_FIXTURES_ENABLED } = await import('@/api/client')
    expect(IS_DEV_FIXTURES_ENABLED).toBe(false)
    await expect(apiClient.getWorkspaces()).resolves.toMatchObject([{ id: workspace, version: 3 }])
    expect(fetch).toHaveBeenNthCalledWith(2, '/api/v1/workspaces?cursor=second%2Fpage',
      expect.objectContaining({ credentials: 'same-origin' }))
  })

  it('submits a forecast preview hash and uses the server approval state and identifier', async () => {
    const response = {
      proposal_id: recordId, workspace_id: workspace, author_id: 'user', kind: 'forecast.save',
      reason: 'save preview', origin: 'manual', preview: { before: null, after: {}, warnings: [] },
      status: 'pending', version: 1, expires_at: '2030-01-01T00:00:00Z',
      eligible_actions: ['reject'], required_approval: 'independent', required_roles: ['reviewer'],
      result: null, payload_hash: 'a'.repeat(64), created_at: '2026-12-31T00:00:00Z',
      review_policy_revision: 1, payload: {},
    }
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(response, { status: 201 }))
    vi.stubGlobal('fetch', fetch)
    const { apiClient } = await import('@/api/client')
    const inputs = {
      opening_cash: '500', monthly_cash_inflow: '100', monthly_cash_outflow: '100',
      inflow_growth_rate: '0', outflow_growth_rate: '0', horizon_months: 2, period_start: '2027-01-01',
      source_snapshot_id: null, currency: 'INR',
    }
    await expect(apiClient.createProposal(workspace, {
      kind: 'forecast.save', target_id: null, expected_target_version: null,
      payload: { assumptions: inputs, preview_hash: 'f'.repeat(64) },
      reason: 'save preview', idempotency_key: 'preview-key',
    })).resolves.toMatchObject({ id: recordId, eligible_actions: ['reject'], status: 'pending' })
    expect(fetch).toHaveBeenCalledWith(`${root}/proposals`, expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        kind: 'forecast.save', target_id: null, expected_target_version: null,
        payload: { inputs, expected_preview_hash: 'f'.repeat(64) }, reason: 'save preview',
        idempotency_key: 'preview-key',
      }),
    }))
  })

  it('revokes the current session and reads events using the sequence cursor', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ items: [], next_cursor: null }))
    vi.stubGlobal('fetch', fetch)
    const { apiClient } = await import('@/api/client')
    await expect(apiClient.logout()).resolves.toBeUndefined()
    await apiClient.getEvents(workspace, 42)
    expect(fetch).toHaveBeenNthCalledWith(1, '/api/v1/auth/logout', expect.objectContaining({ method: 'POST' }))
    expect(fetch).toHaveBeenNthCalledWith(2, `${root}/events?after=42`, expect.anything())
  })
})
