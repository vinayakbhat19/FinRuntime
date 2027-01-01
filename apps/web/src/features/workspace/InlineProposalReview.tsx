import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Clock, ExternalLink, XCircle } from 'lucide-react'
import { apiClient } from '@/api/client'
import type { DecideProposalResponse, MeResponse, Proposal } from '@/api/types'
import { proposalActions } from '@/components/workspaceNavigation'
import { Button, Card, InlineAlert, StatusBadge } from '@/design-system/primitives'
import { createIdempotencyKey, formatDateTime } from '@/lib/format'

export function proposalSourceLabel(proposal: Proposal): string {
  if (proposal.origin === 'manual') return 'Manual'
  if (proposal.origin === 'system') return 'System'
  if (proposal.connection_label?.toLowerCase().includes('claude')) return 'Claude'
  return 'Connected assistant'
}

export function InlineProposalReview({
  workspaceId,
  proposal,
  me,
  highlighted = false,
  onOpenResult,
  onClose,
}: {
  workspaceId: string
  proposal: Proposal
  me: MeResponse | null
  highlighted?: boolean
  onOpenResult?: (res: DecideProposalResponse, proposal: Proposal) => void
  onClose?: () => void
}) {
  const queryClient = useQueryClient()
  const [reason, setReason] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [committed, setCommitted] = useState<DecideProposalResponse | null>(null)

  const actions = proposalActions(me, proposal)
  const isSelfConfirm = proposal.approval_class === 'self_confirm'
  const sourceLabel = proposalSourceLabel(proposal)
  const isPending = proposal.status === 'pending' && !committed
  const awaitingOtherReview = isPending && actions.length === 0

  const decideMutation = useMutation({
    mutationFn: (decision: 'approve' | 'reject') =>
      apiClient.decideProposal(workspaceId, proposal.id, {
        decision,
        expected_payload_hash: proposal.payload_hash,
        reason:
          reason.trim() ||
          (decision === 'approve'
            ? isSelfConfirm
              ? 'Confirmed draft'
              : 'Approved after review'
            : 'Rejected after review'),
        idempotency_key: createIdempotencyKey(`ws-${decision}`),
      }),
    onSuccess: (res) => {
      setErrorMsg(null)
      setCommitted(res)
      queryClient.invalidateQueries({ queryKey: ['proposal', workspaceId, proposal.id] })
      queryClient.invalidateQueries({ queryKey: ['proposals', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['pending-proposals', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['overview', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['modules', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['records', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['policies', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['budget-variance', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['forecasts', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['audit', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['me', workspaceId] })
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Decision failed.')
    },
  })

  const effectiveStatus = committed?.status ?? proposal.status
  const resultId =
    (committed?.result_ref?.id as string | undefined) ??
    (proposal.execution_result_ref?.id as string | undefined) ??
    (committed?.result_ref?.forecast_run_id as string | undefined)

  return (
    <Card
      id={`review-${proposal.id}`}
      tabIndex={-1}
      className={`scroll-mt-6 space-y-4 p-4 sm:p-5 ${
        highlighted ? 'border-[#111315] ring-2 ring-[#111315]/15' : 'border-slate-200'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1 break-words">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge
              tone={
                effectiveStatus === 'executed'
                  ? 'positive'
                  : effectiveStatus === 'pending'
                    ? 'warning'
                    : effectiveStatus === 'rejected'
                      ? 'danger'
                      : 'neutral'
              }
            >
              {effectiveStatus}
            </StatusBadge>
            <StatusBadge tone="info">Source: {sourceLabel}</StatusBadge>
            {awaitingOtherReview && <StatusBadge tone="warning">Awaiting review</StatusBadge>}
          </div>
          <div className="type-body font-semibold text-[#111315]">{proposal.preview.summary}</div>
          <div className="type-caption text-slate-500">
            Reason: {proposal.reason} • Expires {formatDateTime(proposal.expires_at)}
          </div>
        </div>

        {onClose && (
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        )}
      </div>

      {proposal.preview.warnings.length > 0 && (
        <InlineAlert tone="warning" title="Review notes">
          <ul className="list-disc pl-4">
            {proposal.preview.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </InlineAlert>
      )}

      {errorMsg && (
        <InlineAlert tone="danger" title="Could not apply decision">
          {errorMsg}
        </InlineAlert>
      )}

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 min-w-0 rounded-xl border border-slate-200 bg-[#F7F8FA] p-3 md:col-span-6">
          <div className="type-caption mb-1 font-semibold text-slate-500">Before</div>
          <pre className="type-caption max-h-40 overflow-auto font-mono text-slate-700">
            {proposal.preview.before
              ? JSON.stringify(proposal.preview.before, null, 2)
              : 'null (new resource)'}
          </pre>
        </div>
        <div className="col-span-12 min-w-0 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 md:col-span-6">
          <div className="type-caption mb-1 font-semibold text-emerald-800">After</div>
          <pre className="type-caption max-h-40 overflow-auto font-mono text-emerald-950">
            {JSON.stringify(proposal.preview.after, null, 2)}
          </pre>
        </div>
      </div>

      {isPending && actions.length > 0 && (
        <div className="space-y-3 border-t border-slate-100 pt-3">
          <label className="block space-y-1">
            <span className="type-caption font-medium text-slate-600">Review note (optional)</span>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Add note for audit log"
              className="type-body w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[#111315]"
            />
          </label>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {actions.includes('reject') && (
              <Button
                variant="danger"
                size="sm"
                disabled={decideMutation.isPending}
                onClick={() => decideMutation.mutate('reject')}
              >
                <XCircle className="h-3.5 w-3.5" />
                {isSelfConfirm ? 'Discard' : 'Reject change'}
              </Button>
            )}
            {actions.includes('approve') && (
              <Button
                variant="primary"
                size="sm"
                disabled={decideMutation.isPending}
                onClick={() => decideMutation.mutate('approve')}
              >
                <Check className="h-3.5 w-3.5" />
                {decideMutation.isPending
                  ? 'Applying…'
                  : isSelfConfirm
                    ? 'Confirm & save'
                    : 'Approve change'}
              </Button>
            )}
          </div>
        </div>
      )}

      {awaitingOtherReview && (
        <div className="type-caption flex items-center gap-2 rounded-xl bg-slate-50 px-3 py-2 text-slate-600">
          <Clock className="h-3.5 w-3.5 text-amber-600" />
          Awaiting review by an eligible workspace reviewer. Approved live values remain unchanged.
        </div>
      )}

      {committed && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5">
          <span className="type-caption font-medium text-emerald-900">
            Committed: {committed.status} ({formatDateTime(committed.committed_at)})
          </span>
          {resultId && onOpenResult && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onOpenResult(committed, proposal)}
            >
              <ExternalLink className="h-3.5 w-3.5" /> Open saved resource
            </Button>
          )}
        </div>
      )}
    </Card>
  )
}
