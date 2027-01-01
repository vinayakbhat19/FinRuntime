import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { devFixtureStore } from '@/api/devFixtures'
import type { WorkspaceEvent } from '@/api/types'
import { AuthProvider, DEFAULT_WORKSPACE_ID } from '@/auth/AuthContext'
import { AppShell } from '@/components/AppShell'
import { workspaceNotice } from '@/components/workspaceNotices'
import { WorkspacePage } from '@/features/workspace/WorkspacePage'

describe('workspace navigation and updates', () => {
  it('keeps admin and analytics routes outside the operator workspace', async () => {
    devFixtureStore.switchPersona('operator')
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`/app/${DEFAULT_WORKSPACE_ID}/admin`]}>
          <AuthProvider>
            <Routes>
              <Route path="/app/:ws" element={<AppShell />}>
                <Route path="admin" element={<span>Administrative action</span>} />
              </Route>
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('This page is unavailable for your role')).toBeInTheDocument()
    expect(screen.queryByText('Administrative action')).not.toBeInTheDocument()
    expect(screen.queryByText('Workspace controls')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Claude & MCP' })).not.toBeInTheDocument()
    expect(screen.queryByText('Forecasts')).not.toBeInTheDocument()
  })

  it('distinguishes assistant access and proposals from ordinary proposal creation', () => {
    const event: WorkspaceEvent = {
      event_id: 'event', sequence: 5, type: 'proposal.created', workspace_id: 'workspace',
      resource_id: 'proposal', resource_version: 1, created_at: '2026-12-31T00:00:00Z',
    }
    expect(workspaceNotice({ ...event, proposal_origin: 'manual' })).toBeNull()
    expect(workspaceNotice({ ...event, proposal_origin: 'mcp' })).toEqual({
      label: 'Assistant proposal received', to: '/app/workspace/approvals/proposal',
    })
    expect(workspaceNotice({ ...event, type: 'connection.accessed' })).toEqual({
      label: 'Assistant accessed the workspace', to: '/app/workspace/overview#workspace-claude',
    })
  })

  it('keeps workspace options in one navigation bar and jumps to their in-page controls', async () => {
    const { default: userEvent } = await import('@testing-library/user-event')
    devFixtureStore.switchPersona('owner')
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const overview = `/app/${DEFAULT_WORKSPACE_ID}/overview`
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[`${overview}#workspace-forecasts`]}>
          <AuthProvider>
            <Routes>
              <Route path="/app/:ws" element={<AppShell />}>
                <Route path="overview" element={<WorkspacePage />} />
              </Route>
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    )

    const nav = await screen.findByRole('navigation', { name: 'Workspace navigation' })
    for (const label of ['Overview', 'Modules', 'Records', 'Policies', 'Budgets', 'Forecasts',
      'Reviews', 'Claude & MCP', 'Activity', 'Workspace controls', 'Settings']) {
      const link = within(nav).getByRole('link', { name: new RegExp(`^${label}`) })
      expect(link.getAttribute('href')).toMatch(new RegExp(`^${overview}#workspace-`))
    }
    const forecast = await screen.findByRole('spinbutton', { name: 'Horizon (months)' })
    expect(within(nav).getByRole('link', { name: 'Forecasts' })).toHaveAttribute('aria-current', 'location')
    const user = userEvent.setup()
    await user.clear(forecast)
    await user.type(forecast, '3')

    await user.click(within(nav).getByRole('link', { name: 'Claude & MCP' }))
    expect(await screen.findByText('Claude & Remote MCP Connections')).toBeVisible()
    await waitFor(() => expect(document.getElementById('workspace-claude')).toHaveFocus())
    await user.click(within(nav).getByRole('link', { name: 'Records' }))
    await user.click(await screen.findByRole('button', { name: 'Edit module schema' }))
    expect(await screen.findByText(/Edit Module: Vendor Requests/)).toBeVisible()
    await user.click(within(nav).getByRole('link', { name: 'Forecasts' }))
    expect(screen.getByRole('spinbutton', { name: 'Horizon (months)' })).toHaveValue(3)
  })
})

it('lets a first-time user hide the guidance while keeping the permitted tools', async () => {
  const { WorkspaceGuide } = await import('@/features/overview/WorkspaceGuide')
  const { default: userEvent } = await import('@testing-library/user-event')
  devFixtureStore.switchPersona('operator')
  const me = devFixtureStore.getMe()
  render(
    <MemoryRouter>
      <WorkspaceGuide me={me} workspaceId="guide-test" moduleCount={1}
        savedForecast={false} pendingReview={0} drafts={1} />
    </MemoryRouter>,
  )
  expect(screen.getByText('When Claude proposes a change')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /Reviews/ })).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: /Workspace controls/ })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Hide guide' }))
  expect(screen.queryByText('When Claude proposes a change')).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: /Reviews/ })).toBeInTheDocument()
})
