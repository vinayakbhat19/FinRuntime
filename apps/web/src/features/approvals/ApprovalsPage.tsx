import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { apiClient } from '@/api/client'
import { DEFAULT_WORKSPACE_ID, useAuth } from '@/auth/AuthContext'
import { PageHeader } from '@/design-system/primitives'
import { ApprovalQueueCard } from '@/features/workspace/ApprovalQueueCard'

export function ApprovalsPage() {
  const { ws } = useParams<{ ws: string }>()
  const workspaceId = ws ?? DEFAULT_WORKSPACE_ID
  const { me } = useAuth()

  const { data: proposals = [], isLoading } = useQuery({
    queryKey: ['proposals', workspaceId],
    queryFn: () => apiClient.getProposals(workspaceId),
  })

  if (isLoading) {
    return <div className="h-56 animate-pulse rounded-2xl bg-slate-200" />
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Approvals" />
      <ApprovalQueueCard workspaceId={workspaceId} proposals={proposals} me={me} />
    </div>
  )
}
