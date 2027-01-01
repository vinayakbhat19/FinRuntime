import { useState } from 'react'
import { Link, Navigate, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  Activity, Banknote, Bell, Blocks, CheckSquare, ChevronRight, Database, LayoutDashboard,
  Link2, Scale, Search, Settings, ShieldAlert, ShieldCheck, TrendingUp,
} from 'lucide-react'
import { apiClient } from '@/api/client'
import { useWorkspaceEvents } from '@/api/realtime'
import { DEFAULT_WORKSPACE_ID, useAuth } from '@/auth/AuthContext'
import { InlineAlert } from '@/design-system/primitives'
import { cn, formatDateTime } from '@/lib/format'
import {
  canReviewProposal, workspaceAccess, workspaceDestinationPath, workspaceDestinations,
  workspaceRouteAllowed,
} from './workspaceNavigation'
import { workspaceNotice } from './workspaceNotices'
import { ProfileMenu } from './ProfileMenu'

const destinationIcons = {
  overview: LayoutDashboard, modules: Blocks, records: Database, policies: Scale, budgets: Banknote,
  forecasts: TrendingUp, reviews: CheckSquare, claude: Link2, activity: Activity,
  controls: ShieldAlert, settings: Settings,
}

export function AppShell() {
  const { ws } = useParams<{ ws: string }>()
  const workspaceId = ws ?? DEFAULT_WORKSPACE_ID
  const location = useLocation()
  const navigate = useNavigate()
  const base = `/app/${workspaceId}`
  const segment = location.pathname.split('/')[3] ?? ''
  const { me, isLoading, isAuthenticated, error, switchDemoPersona, logout } = useAuth()
  const [search, setSearch] = useState('')
  const [logoutError, setLogoutError] = useState<string | null>(null)
  const access = workspaceAccess(me)
  const { health, notices: events, dismissNotices } = useWorkspaceEvents(access.approvals ? workspaceId : undefined, me?.user.id)
  const notices = events.filter((event) => event.workspace_id === workspaceId &&
    (!event.type.startsWith('connection.') || access.connections))
  const { data: proposals = [] } = useQuery({
    queryKey: ['proposals', workspaceId],
    queryFn: () => apiClient.getProposals(workspaceId),
    enabled: access.approvals,
  })
  const pendingCount = proposals.filter((proposal) => canReviewProposal(me, proposal)).length

  if (isLoading) return <div aria-label="Loading workspace" className="min-h-screen bg-[#F7F8FA]" />
  if (error) {
    return <main className="mx-auto max-w-xl space-y-3 p-6">
      <InlineAlert tone="danger" title="Workspace unavailable">{error.message}</InlineAlert>
      <Link to="/onboarding" className="text-sm font-semibold text-teal-700">Choose a workspace</Link>
    </main>
  }
  if (!isAuthenticated || !me) return <Navigate to="/login" replace />
  if (!segment) return <Navigate to={`${base}/overview`} replace />

  const selectedDestination = location.hash.startsWith('#workspace-')
    ? location.hash.slice('#workspace-'.length)
    : segment === 'overview' || segment === 'workspace' ? 'overview' : null

  const destinations = workspaceDestinations(access)
  const currentLabel = destinations.find(({ id }) => id === selectedDestination)?.label ?? 'Workspace'
  const matches = search.trim()
    ? destinations.filter(({ label }) => label.toLowerCase().includes(search.trim().toLowerCase()))
    : []

  return (
    <div className="min-h-screen bg-[#f3f5f2] lg:grid lg:grid-cols-[13.75rem_minmax(0,1fr)]">
      <aside className="border-b border-[#dce4de] bg-[#eaf0eb] lg:sticky lg:top-0 lg:h-dvh lg:overflow-y-auto lg:border-r lg:border-b-0">
        <div className="px-4 pt-4 lg:px-5 lg:pt-6">
          <Link to={workspaceDestinationPath(workspaceId, 'overview')}
            className="flex items-center gap-2.5 text-base font-bold tracking-tight text-[#12352b]">
            <span className="grid h-8 w-8 place-items-center rounded-xl bg-[#154c3b] text-white">
              <ShieldCheck className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            FinRuntime
          </Link>
          <Link to="/onboarding" title={me.workspace.name}
            className="mt-4 flex items-center justify-between gap-2 rounded-lg border border-[#d3dfd7] bg-white/60 px-3 py-2 text-xs font-semibold text-[#284e3f] hover:bg-white">
            <span className="truncate">{me.workspace.name}</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </Link>
        </div>
        <nav aria-label="Workspace navigation" className="flex gap-1 overflow-x-auto px-3 py-3 lg:flex-col lg:overflow-visible lg:px-4 lg:py-5">
          {destinations.map(({ id, label }) => {
            const Icon = destinationIcons[id as keyof typeof destinationIcons] ?? Settings
            const selected = selectedDestination === id
            return (
              <Link key={id} to={workspaceDestinationPath(workspaceId, id)}
                aria-current={selected ? 'location' : undefined}
                className={cn(
                  'flex shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg border border-transparent px-3 py-2 text-[13px] font-medium',
                  selected ? 'border-[#c9dbd0] bg-white font-semibold text-[#16483a] shadow-xs'
                    : 'text-[#405b50] hover:bg-white/70 hover:text-[#16483a]',
                )}>
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {label}
                {id === 'reviews' && pendingCount > 0 && (
                  <span aria-label={`${pendingCount} ready for your review`}
                    className="ml-auto rounded-full bg-[#154c3b] px-1.5 text-xs text-white">{pendingCount}</span>
                )}
              </Link>
            )
          })}
        </nav>
      </aside>

      <div className="min-w-0">
        <header className="border-b border-[#e2e8e3] bg-white">
          <div className="mx-auto flex max-w-[100rem] items-center gap-3 px-4 py-3 sm:px-7">
            <div className="hidden items-center gap-2 text-xs text-[#53655e] sm:flex">
              <Link to={workspaceDestinationPath(workspaceId, 'overview')} className="hover:underline">Workspace</Link>
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="font-semibold text-[#213c34]">{currentLabel}</span>
            </div>
            <form className="relative ml-auto min-w-0 flex-1 sm:max-w-xs" role="search"
              onSubmit={(event) => {
                event.preventDefault()
                if (matches[0]) {
                  navigate(workspaceDestinationPath(workspaceId, matches[0].id))
                  setSearch('')
                }
              }}>
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#53655e]" aria-hidden="true" />
              <input type="search" value={search} onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Escape') setSearch('') }}
                onFocus={(event) => event.currentTarget.select()}
                onBlur={(event) => { if (!event.currentTarget.form?.contains(event.relatedTarget)) setSearch('') }}
                aria-label="Search workspace options" placeholder="Find a workspace option"
                className="w-full rounded-lg border border-[#dce5df] bg-[#f7faf7] py-2 pl-9 pr-3 text-sm text-[#12352b]" />
              {search.trim() && (
                <ul className="absolute top-full z-40 mt-1 w-full rounded-lg border border-[#dce5df] bg-white p-1 text-sm shadow-lg">
                  {matches.length ? matches.map(({ id, label }) => (
                    <li key={id}>
                      <Link to={workspaceDestinationPath(workspaceId, id)} onClick={() => setSearch('')}
                        className="block rounded px-3 py-2 text-[#12352b] hover:bg-[#eaf0eb]">{label}</Link>
                    </li>
                  )) : <li className="px-3 py-2 text-[#53655e]">No matching options</li>}
                </ul>
              )}
            </form>
            <div className="flex shrink-0 items-center gap-2">
              {access.approvals && (
                <details className="relative">
                  <summary aria-label="Workspace updates" className="btn-spring type-caption inline-flex cursor-pointer list-none items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
                    <Bell className="h-4 w-4 text-teal-700" aria-hidden="true" />
                    <span className="sr-only" role="status">Updates ({notices.length})</span>
                    {notices.length > 0 && <span aria-hidden="true">{notices.length}</span>}
                  </summary>
                  <div className="animate-popover-in absolute -right-10 top-11 z-30 w-[min(22rem,calc(100vw-2rem))] rounded-xl border border-slate-200 bg-white shadow-lg sm:right-0">
                    {notices.length === 0 && <p className="px-4 py-3 text-sm text-slate-600">No new updates.</p>}
                    <ul className="max-h-96 divide-y divide-slate-100 overflow-auto">
                      {notices.map((event) => {
                        const notice = workspaceNotice(event)
                        if (!notice) return null
                        return <li key={event.event_id}>
                          <Link className="block px-4 py-3 text-sm hover:bg-slate-50" to={notice.to}>
                            {notice.label}
                            <span className="block text-xs text-slate-500">{formatDateTime(event.created_at)}</span>
                          </Link>
                        </li>
                      })}
                    </ul>
                    {notices.length > 0 && <button type="button" onClick={dismissNotices} className="btn-spring type-caption w-full border-t border-slate-100 p-3 text-slate-600 hover:bg-slate-50">Dismiss updates</button>}
                  </div>
                </details>
              )}
              <ProfileMenu
                me={me}
                onSwitchPersona={(role) => { dismissNotices(); switchDemoPersona(role) }}
                onLogout={() => {
                  setLogoutError(null)
                  return logout().catch((failure: Error) => {
                    setLogoutError(failure.message)
                    throw failure
                  })
                }}
              />
            </div>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[100rem] space-y-5 px-4 py-6 sm:px-7 sm:py-7">
          {logoutError && <InlineAlert tone="danger" title="Sign-out failed">{logoutError}</InlineAlert>}
          {me.workspace.mutation_frozen && <InlineAlert tone="danger" title="Workspace changes paused" />}
          {access.approvals && health === 'reconnecting' && <div role="status" className="type-caption text-slate-500">Reconnecting updates…</div>}
          {workspaceRouteAllowed(access, segment) ? <Outlet /> : (
            <InlineAlert tone="warning" title="This page is unavailable for your role">
              <Link to={base} className="underline">Back to workspace</Link>
            </InlineAlert>
          )}
        </main>
      </div>
    </div>
  )
}
