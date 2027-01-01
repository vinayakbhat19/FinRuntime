import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { devFixtureStore, ApiClientError } from '@/api/devFixtures'
import { AuthProvider, DEFAULT_WORKSPACE_ID } from '@/auth/AuthContext'
import { BudgetsPage } from '@/features/budgets/BudgetsPage'
import { ApprovalDetailPage } from '@/features/approvals/ApprovalDetailPage'

function renderWithProviders(initialEntry: string, element: React.ReactNode, path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AuthProvider workspaceId={DEFAULT_WORKSPACE_ID}>
          <Routes>
            <Route path={path} element={element} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('FinRuntime Frontend & Dev Fixture Invariants', () => {
  it('computes exact Section 7.5 forecast fixture and rejects -100% growth', () => {
    const res = devFixtureStore.previewForecast({
      opening_cash: '1000000.00',
      monthly_cash_inflow: '200000.00',
      monthly_cash_outflow: '300000.00',
      inflow_growth_rate: '0.10',
      outflow_growth_rate: '0.00',
      horizon_months: 3,
      currency: 'INR',
      period_start: '2027-01-01',
      source_snapshot_id: null,
    })

    expect(res.periods).toHaveLength(3)
    expect(res.periods[0].closing_cash).toBe('900000.00')
    expect(res.periods[1].inflow).toBe('220000.00')
    expect(res.periods[1].closing_cash).toBe('820000.00')
    expect(res.periods[2].closing_cash).toBe('762000.00')
    expect(res.depletion_month).toBeNull()

    expect(() =>
      devFixtureStore.previewForecast({
        opening_cash: '1000000.00',
        monthly_cash_inflow: '200000.00',
        monthly_cash_outflow: '300000.00',
        inflow_growth_rate: '-1.00',
        outflow_growth_rate: '0.00',
        horizon_months: 3,
        currency: 'INR',
        period_start: '2027-01-01',
        source_snapshot_id: null,
      }),
    ).toThrow(ApiClientError)
  })

  it('renders N/A variance percentage for zero-budget lines in BudgetsPage', async () => {
    renderWithProviders(
      `/app/${DEFAULT_WORKSPACE_ID}/budgets`,
      <BudgetsPage />,
      '/app/:ws/budgets',
    )

    expect(await screen.findByText('Unbudgeted Incident Reserve')).toBeInTheDocument()
    const naBadges = await screen.findAllByText('N/A')
    expect(naBadges.length).toBeGreaterThan(0)
  })

  it('enforces separation of duties on independent proposals in ApprovalDetailPage', async () => {
    // Owner authored prop-pend-01; owner should see separation-of-duties notice and disabled approve button
    devFixtureStore.switchPersona('owner')

    renderWithProviders(
      `/app/${DEFAULT_WORKSPACE_ID}/approvals/prop-pend-01`,
      <ApprovalDetailPage />,
      '/app/:ws/approvals/:id',
    )

    expect(
      await screen.findByText(/Awaiting an independent reviewer/i),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve changes' })).not.toBeInTheDocument()
  })

  it('blocks self-approval in devFixtureStore and allows independent reviewer rejection without mutating policy', () => {
    devFixtureStore.switchPersona('owner')
    const prop = devFixtureStore.proposals.find((p) => p.id === 'prop-pend-01')!
    const policyBefore = devFixtureStore.policies.find((p) => p.id === 'pol-refund-01')!
    const versionBefore = policyBefore.version

    expect(() =>
      devFixtureStore.decideProposal('prop-pend-01', {
        decision: 'approve',
        expected_payload_hash: prop.payload_hash,
        reason: 'Self-approve attempt',
        idempotency_key: 'test-self-1',
      }),
    ).toThrow(ApiClientError)

    devFixtureStore.switchPersona('reviewer')
    const res = devFixtureStore.decideProposal('prop-pend-01', {
      decision: 'reject',
      expected_payload_hash: prop.payload_hash,
      reason: 'Keep threshold at INR 10,000 for now',
      idempotency_key: 'test-rej-1',
    })
    expect(res.status).toBe('rejected')
    expect(devFixtureStore.policies.find((p) => p.id === 'pol-refund-01')!.version).toBe(
      versionBefore,
    )
  })
})


it('uses a confirm-and-save action for a manual forecast draft', async () => {
  devFixtureStore.switchPersona('designer')
  const draft = devFixtureStore.createProposal({
    kind: 'forecast.save',
    target_id: null,
    expected_target_version: null,
    idempotency_key: 'manual-draft-review-fixture',
    reason: 'Save the exact manual forecast',
    payload: { assumptions: {
      opening_cash: '1000000.00', monthly_cash_inflow: '200000.00',
      monthly_cash_outflow: '300000.00', inflow_growth_rate: '0.10',
      outflow_growth_rate: '0.00', horizon_months: 3, currency: 'INR',
      period_start: '2027-01-01', source_snapshot_id: null,
    } },
  })
  renderWithProviders(
    `/app/${DEFAULT_WORKSPACE_ID}/approvals/${draft.id}`,
    <ApprovalDetailPage />,
    '/app/:ws/approvals/:id',
  )
  expect(await screen.findByRole('heading', { name: 'Confirm your draft' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Approve changes' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Confirm & save forecast' }))
  expect(await screen.findByRole('link', { name: 'View saved result' })).toBeInTheDocument()
})
