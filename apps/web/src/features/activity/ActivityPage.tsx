import { useNavigate, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { apiClient } from '@/api/client'
import { DEFAULT_WORKSPACE_ID, useAuth } from '@/auth/AuthContext'
import { PageHeader } from '@/design-system/primitives'
import { AgentBranchHistory } from '@/features/workspace/AgentBranchHistory'

export function ActivityPage() {
  const { ws } = useParams<{ ws: string }>()
  const workspaceId = ws ?? DEFAULT_WORKSPACE_ID
  const navigate = useNavigate()
  const { me } = useAuth()

  const { data: events = [], isLoading: loadingAudit } = useQuery({
    queryKey: ['audit', workspaceId],
    queryFn: () => apiClient.getAuditEvents(workspaceId),
  })

  const { data: proposals = [], isLoading: loadingProposals } = useQuery({
    queryKey: ['proposals', workspaceId],
    queryFn: () => apiClient.getProposals(workspaceId),
  })

  if (loadingAudit || loadingProposals) {
    return <div className="h-56 animate-pulse rounded-2xl bg-slate-200" />
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Agent & Audit Branch History" />
      <AgentBranchHistory
        workspaceName={me?.workspace.name ?? 'Workspace'}
        proposals={proposals}
        auditEvents={events}
        onOpenProposal={(id) => {
          const isProposal = proposals.some((p) => p.id === id)
          if (isProposal) {
            navigate(`/app/${workspaceId}/approvals/${id}`)
          }
        }}
      />
    </div>
  )
}
