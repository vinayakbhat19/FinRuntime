import type { MeResponse, Proposal } from '@/api/types'

export function workspaceAccess(me: MeResponse | null) {
  const has = (scope: string) => Boolean(me?.scopes.includes(scope))
  return {
    overview: has('financial:read'),
    forecasts: has('analytics:read'),
    budgets: has('financial:read'),
    modules: has('modules:read'),
    records: has('records:read'),
    builder: has('module:propose'),
    policies: has('policy:read'),
    approvals: has('proposal:read'),
    review: has('proposal:decide'),
    activity: has('audit:read'),
    connections: has('connection:manage'),
    admin: has('workspace:freeze') || has('workspace:admin'),
    settings: Boolean(me),
  }
}

export function proposalActions(me: MeResponse | null, proposal: Proposal): ('approve' | 'reject')[] {
  if (!me || proposal.status !== 'pending') return []
  if (proposal.eligible_actions) return proposal.eligible_actions
  if (proposal.approval_class === 'self_confirm') {
    if (proposal.author_id !== me.user.id || proposal.origin !== 'manual') return []
  } else if (!workspaceAccess(me).review || proposal.author_id === me.user.id) {
    return []
  }
  return me.workspace.mutation_frozen && proposal.kind !== 'workspace.unfreeze' ? ['reject'] : ['approve', 'reject']
}

export function canReviewProposal(me: MeResponse | null, proposal: Proposal): boolean {
  return proposal.approval_class === 'independent' && proposalActions(me, proposal).length > 0
}

export type WorkspacePanel = 'records' | 'budgets' | 'settings'

export function workspaceDestinations(access: ReturnType<typeof workspaceAccess>) {
  const items: { id: string; label: string; allowed: boolean; panel?: WorkspacePanel }[] = [
    { id: 'overview', label: 'Overview', allowed: true },
    { id: 'modules', label: 'Modules', allowed: access.modules, panel: 'records' },
    { id: 'records', label: 'Records', allowed: access.records, panel: 'records' },
    { id: 'policies', label: 'Policies', allowed: access.policies, panel: 'records' },
    { id: 'budgets', label: 'Budgets', allowed: access.budgets, panel: 'budgets' },
    { id: 'forecasts', label: 'Forecasts', allowed: access.forecasts, panel: 'budgets' },
    { id: 'reviews', label: 'Reviews', allowed: access.approvals },
    { id: 'claude', label: 'Claude & MCP', allowed: access.connections, panel: 'settings' },
    { id: 'activity', label: 'Activity', allowed: access.activity, panel: 'settings' },
    { id: 'controls', label: 'Workspace controls', allowed: access.admin, panel: 'settings' },
    { id: 'settings', label: 'Settings', allowed: access.settings, panel: 'settings' },
  ]
  return items.filter((item) => item.allowed)
}

export function workspaceDestinationPath(workspaceId: string, destination: string) {
  return `/app/${encodeURIComponent(workspaceId)}/overview#workspace-${destination}`
}

export function workspaceRouteAllowed(access: ReturnType<typeof workspaceAccess>, segment: string) {
  switch (segment) {
    case '': return true
    case 'workspace':
    case 'overview': return access.settings
    case 'dashboard': return access.overview
    case 'analysis':
    case 'forecasts': return access.forecasts
    case 'budgets': return access.budgets
    case 'modules': return access.modules
    case 'm': return access.records
    case 'builder': return access.builder
    case 'policies': return access.policies
    case 'approvals': return access.approvals
    case 'activity': return access.activity
    case 'connections': return access.connections
    case 'admin': return access.admin
    case 'settings': return access.settings
    default: return false
  }
}
