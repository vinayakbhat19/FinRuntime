import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { devFixtureStore } from '@/api/devFixtures'
import { useWorkspaceEvents } from '@/api/realtime'
import { AuthProvider, DEFAULT_WORKSPACE_ID, useAuth } from '@/auth/AuthContext'
import { WorkspacePage } from '@/features/workspace/WorkspacePage'

function WorkspaceWithEvents() {
  const { workspaceId, me } = useAuth()
  useWorkspaceEvents(workspaceId, me?.user.id)
  return <WorkspacePage />
}

function renderWorkspace(initialEntry: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <AuthProvider workspaceId={DEFAULT_WORKSPACE_ID}>
          <Routes>
            <Route path="/app/:ws/overview" element={<WorkspaceWithEvents />} />
            <Route path="/app/:ws/approvals/:id" element={<WorkspacePage />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('One Workspace Page acceptance', () => {
  it('shows Needs your review notice, Claude source label, and opens legacy approval_url in-workspace', async () => {
    devFixtureStore.switchPersona('reviewer')
    renderWorkspace(`/app/${DEFAULT_WORKSPACE_ID}/approvals/prop-pend-01`)

    expect(await screen.findByText(/Needs your review/i)).toBeInTheDocument()
    expect(await screen.findByText(/Source: Claude/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Approve change/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Reject change/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument()
    await userEvent.keyboard('a')
    expect(screen.getByRole('button', { name: /Approve change/i })).toBeEnabled()
  })

  it('shows Awaiting review to the author on an independent proposal and allows manual module creation even when Claude is revoked', async () => {
    devFixtureStore.switchPersona('owner')
    devFixtureStore.revokeConnection('conn-claude-01')

    renderWorkspace(`/app/${DEFAULT_WORKSPACE_ID}/overview`)

    expect(
      await screen.findByText(/Manage records, rules, budgets, and forecasts here./i),
    ).toBeInTheDocument()

    // Manual module builder remains available after revoking Claude
    const newModuleBtn = await screen.findByRole('button', { name: /New module/i })
    await userEvent.click(newModuleBtn)
    expect(await screen.findByText('New Module Proposal')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Propose module/i }))
    expect((await screen.findAllByText('Awaiting review')).length).toBeGreaterThan(0)
  })

  it('supports manual budget editing and synthetic actuals publication in Budgets and forecasts', async () => {
    devFixtureStore.switchPersona('owner')
    renderWorkspace(`/app/${DEFAULT_WORKSPACE_ID}/overview`)

    await userEvent.click(await screen.findByRole('button', { name: /Budgets and forecasts/i }))

    await userEvent.click(await screen.findByRole('button', { name: 'Edit budget' }))
    await userEvent.click(screen.getByRole('button', { name: 'Propose budget' }))
    expect((await screen.findAllByText(/Update budget line cloud_infra/i)).length).toBeGreaterThan(0)

    await userEvent.click(screen.getByRole('button', { name: 'Publish synthetic actuals' }))
    await userEvent.click(screen.getByRole('button', { name: 'Propose actuals' }))
    expect(
      (await screen.findAllByText('Publish synthetic actuals snapshot (2026-12-01)')).length,
    ).toBeGreaterThan(0)
  })

  it('updates the queue after an event and shows decision controls only after opening the proposal', async () => {
    devFixtureStore.switchPersona('reviewer')
    renderWorkspace(`/app/${DEFAULT_WORKSPACE_ID}/overview`)
    await screen.findByRole('heading', { name: /KestrelPay/i })
    expect(screen.queryByRole('button', { name: 'Reject change' })).not.toBeInTheDocument()

    const moduleKey = 'event_check_module'
    act(() => {
      devFixtureStore.switchPersona('owner')
      devFixtureStore.createProposal({
        kind: 'record.create',
        target_id: null,
        expected_target_version: null,
        payload: { module_key: moduleKey, values: {} },
        reason: 'Check an incoming workspace event',
        idempotency_key: 'pending-review-event-check',
      })
      devFixtureStore.switchPersona('reviewer')
    })

    expect(await screen.findByText(`Create record in module ${moduleKey}`)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reject change' })).not.toBeInTheDocument()
  })
})
