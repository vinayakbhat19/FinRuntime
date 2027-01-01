import type { WorkspaceEvent } from '@/api/types'
import { workspaceDestinationPath } from './workspaceNavigation'

export function workspaceNotice(event: WorkspaceEvent) {
  const workspace = `/app/${event.workspace_id}`
  switch (event.type) {
    case 'proposal.created':
      return event.proposal_origin === 'mcp'
        ? { label: 'Assistant proposal received', to: `${workspace}/approvals/${event.resource_id}` }
        : null
    case 'proposal.executed':
      return { label: 'Proposal approved and applied', to: `${workspace}/approvals/${event.resource_id}` }
    case 'proposal.rejected':
      return { label: 'Proposal rejected', to: `${workspace}/approvals/${event.resource_id}` }
    case 'proposal.cancelled':
      return { label: 'Proposal cancelled', to: `${workspace}/approvals/${event.resource_id}` }
    case 'proposal.expired':
    case 'proposal.stale':
      return { label: 'Proposal needs to be resubmitted', to: `${workspace}/approvals/${event.resource_id}` }
    case 'connection.accessed':
      return { label: 'Assistant accessed the workspace', to: workspaceDestinationPath(event.workspace_id, 'claude') }
    case 'connection.created':
      return { label: 'Assistant access granted', to: workspaceDestinationPath(event.workspace_id, 'claude') }
    case 'connection.revoked':
      return { label: 'Assistant access revoked', to: workspaceDestinationPath(event.workspace_id, 'claude') }
    case 'workspace.frozen':
      return { label: 'Workspace changes paused', to: workspaceDestinationPath(event.workspace_id, 'settings') }
    case 'workspace.unfrozen':
      return { label: 'Workspace changes resumed', to: workspaceDestinationPath(event.workspace_id, 'settings') }
    case 'policy.updated':
      return { label: 'Policy updated', to: workspaceDestinationPath(event.workspace_id, 'policies') }
    default:
      return null
  }
}
