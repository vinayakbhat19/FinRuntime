import { Link } from 'react-router-dom'
import { ArrowRight } from 'lucide-react'
import type { MeResponse, Proposal } from '@/api/types'
import { proposalActions } from '@/components/workspaceNavigation'
import { StatusBadge } from '@/design-system/primitives'
import { formatDateTime } from '@/lib/format'
import { proposalSourceLabel } from './InlineProposalReview'

export function ApprovalQueueCard({
  workspaceId,
  proposals,
  me,
  focusedProposalId,
}: {
  workspaceId: string
  proposals: Proposal[]
  me: MeResponse | null
  focusedProposalId?: string | null
}) {
  const pendingCount = proposals.filter((proposal) => proposal.status === 'pending').length

  return (
    <section aria-label="Review queue" className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 sm:px-5">
        <h2 className="type-body font-semibold text-[#111315]">Review queue</h2>
        <span className="type-caption text-slate-600" role="status">{pendingCount} pending</span>
      </div>
      {proposals.length === 0 ? (
        <p className="type-body px-4 py-4 text-slate-600 sm:px-5">No pending reviews.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {proposals.map((proposal) => {
            const actionable = proposalActions(me, proposal).length > 0
            const pending = proposal.status === 'pending'
            return (
              <li key={proposal.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-5">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="type-body break-words font-medium text-[#111315]">{proposal.preview.summary}</p>
                  <p className="type-caption break-words text-slate-500">
                    {proposalSourceLabel(proposal)} · {formatDateTime(proposal.created_at)}
                  </p>
                </div>
                <StatusBadge tone={pending ? 'warning' : proposal.status === 'executed' ? 'positive' : 'neutral'}>
                  {pending ? actionable ? 'Ready for review' : 'Awaiting review' : proposal.status}
                </StatusBadge>
                <Link
                  to={`/app/${workspaceId}/overview?review=${encodeURIComponent(proposal.id)}`}
                  aria-current={focusedProposalId === proposal.id ? 'true' : undefined}
                  className="type-caption inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold text-teal-800 hover:underline"
                >
                  {actionable ? 'Review change' : 'View change'} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
