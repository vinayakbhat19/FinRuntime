import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ShieldAlert, XCircle } from 'lucide-react'
import { apiClient } from '@/api/client'
import { proposalActions } from '@/components/workspaceNavigation'
import { DEFAULT_WORKSPACE_ID, useAuth } from '@/auth/AuthContext'
import {
  Button,
  Card,
  CardHeader,
  InlineAlert,
  PageHeader,
  StatusBadge,
} from '@/design-system/primitives'
import { createIdempotencyKey, formatDateTime } from '@/lib/format'

export function ApprovalDetailPage() {
  const { ws, id } = useParams<{ ws: string; id: string }>()
  const workspaceId = ws ?? DEFAULT_WORKSPACE_ID
  const proposalId = id ?? ''
  const queryClient = useQueryClient()
  const { me } = useAuth()

  const [reason, setReason] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [commitMessage, setCommitMessage] = useState<string | null>(null)

  const { data: proposal, isLoading, isError, error } = useQuery({
    queryKey: ['proposal', workspaceId, proposalId],
    queryFn: () => apiClient.getProposal(workspaceId, proposalId),
    enabled: Boolean(proposalId),
  })

  const decideMutation = useMutation({
    mutationFn: (decision: 'approve' | 'reject') => {
      if (!proposal) throw new Error('Proposal not loaded')
      return apiClient.decideProposal(workspaceId, proposal.id, {
        decision,
        expected_payload_hash: proposal.payload_hash,
        reason:
          reason.trim() ||
          (decision === 'approve' ? 'Approved after diff review' : 'Rejected after review'),
        idempotency_key: createIdempotencyKey(`dec-${decision}`),
      })
    },
    onSuccess: (res) => {
      setErrorMsg(null)
      setCommitMessage(res.committed_at ? `Committed status "${res.status}" at ${formatDateTime(res.committed_at)}.` : `Committed status "${res.status}".`)
      queryClient.invalidateQueries({ queryKey: ['proposal', workspaceId, proposalId] })
      queryClient.invalidateQueries({ queryKey: ['proposals', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['overview', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['policies', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['modules', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['records', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['forecasts', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['audit', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['me', workspaceId] })
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Decision failed.')
    },
  })

  if (isLoading) return <div className="h-64 animate-pulse rounded-2xl bg-slate-200" />
  if (isError || !proposal) {
    return (
      <InlineAlert tone="danger" title="Proposal Not Found">
        {error instanceof Error ? error.message : 'Unable to load proposal.'}
      </InlineAlert>
    )
  }

  const isPending = proposal.status === 'pending'
  const isManual = proposal.approval_class === 'self_confirm'
  const isAssistant = proposal.origin === 'mcp'
  const eligibleActions = proposalActions(me, proposal)
  const canApprove = eligibleActions.includes('approve')
  const canReject = eligibleActions.includes('reject')
  const isAuthor = proposal.author_id === me?.user.id
  const summary = isManual
    ? 'Confirm the exact draft you just prepared.'
    : isAssistant
      ? 'Review the changes proposed by your connected assistant.'
      : 'An independent reviewer must decide this change.'
  const result = proposal.execution_result_ref
  const resultId = typeof result?.id === 'string' ? result.id : typeof result?.forecast_id === 'string' ? result.forecast_id : null
  const destination = resultId && (result?.type === 'forecast' || proposal.kind === 'forecast.save') ? `forecasts/${resultId}`
    : resultId && result?.type === 'record' && typeof proposal.payload.module_id === 'string'
      ? `m/${proposal.payload.module_id}/${resultId}`
      : null

  return (
    <div className="space-y-6">
      <PageHeader
        title={isManual ? (isPending ? 'Confirm your draft' : 'Your draft confirmation') : isAssistant ? 'Assistant proposal' : 'Change review'}
        description={isPending ? summary : proposal.preview.summary}
        badge={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge
              tone={
                proposal.status === 'executed'
                  ? 'positive'
                  : proposal.status === 'pending'
                    ? 'warning'
                    : proposal.status === 'rejected'
                      ? 'danger'
                      : 'neutral'
              }
            >
              {proposal.status}
            </StatusBadge>
            <StatusBadge tone={proposal.origin === 'mcp' ? 'info' : 'neutral'}>
              {isAssistant ? 'Assistant' : 'Manual'}
            </StatusBadge>
          </div>
        }
        actions={
          <Link to={`/app/${workspaceId}/approvals`}>
            <Button variant="secondary" size="sm">
              All proposals
            </Button>
          </Link>
        }
      />

      {commitMessage && (
        <InlineAlert tone="positive" title="Decision recorded">
          {commitMessage}
        </InlineAlert>
      )}

      {errorMsg && (
        <InlineAlert tone="danger" title="Decision Rejected by Server">
          {errorMsg}
        </InlineAlert>
      )}

      {proposal.preview.warnings.length > 0 && (
        <InlineAlert tone="warning" title="Impact & Governance Warnings">
          <ul className="list-disc pl-4">
            {proposal.preview.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </InlineAlert>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Current state" />
          <pre className="max-h-72 overflow-auto bg-[#FAF7F2] p-5 font-mono text-xs text-slate-700">
            {proposal.preview.before
              ? JSON.stringify(proposal.preview.before, null, 2)
              : 'null (new resource)'}
          </pre>
        </Card>

        <Card>
          <CardHeader
            title="Proposed changes"
          />
          <pre className="max-h-72 overflow-auto bg-[#ECFDF5] p-5 font-mono text-xs text-[#064E3B]">
            {JSON.stringify(proposal.preview.after, null, 2)}
          </pre>
        </Card>
      </div>

      <Card className="grid gap-4 p-5 text-xs sm:grid-cols-3">
        <div>
          <div className="font-semibold text-slate-500">Author</div>
          <div className="mt-1 font-semibold text-[#0B1120]">{proposal.author_name}</div>
          <div className="mt-0.5 text-slate-600">{proposal.reason}</div>
        </div>
        <div>
          <div className="font-semibold text-slate-500">Canonical Payload Hash (SHA-256)</div>
          <div className="mt-1 break-all font-mono text-[11px] text-slate-700">
            {proposal.payload_hash}
          </div>
        </div>
        <div>
          <div className="font-semibold text-slate-500">Target Version & Expiry</div>
          <div className="mt-1 font-mono text-[#0B1120]">
            v{proposal.expected_target_version ?? 'new'} • Expires{' '}
            {formatDateTime(proposal.expires_at)}
          </div>
        </div>
      </Card>

      {isPending ? (
        <Card className="space-y-4 p-5">
          <div className="flex items-center gap-2 text-sm font-bold text-[#0B1120]">
            <ShieldAlert className="h-4 w-4 text-amber-600" aria-hidden="true" />
            {isManual ? 'Your confirmation' : 'Reviewer decision'}
          </div>

          {!eligibleActions.length && (
            <InlineAlert tone="warning" title={isManual ? 'Original session required' : 'Awaiting an independent reviewer'}>
              {isManual && isAuthor ? 'Open this draft in the browser session that created it, or start a new draft.' : null}
            </InlineAlert>
          )}

          {eligibleActions.length > 0 && (
            <>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">
                  Decision note
                </span>
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Verified against Q1 budget and policy rules"
                  className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-2 text-sm text-[#0B1120]"
                />
              </label>

              <div className="flex flex-wrap items-center justify-end gap-3">
                <Button
                  variant="danger"
                  disabled={!canReject || decideMutation.isPending}
                  onClick={() => decideMutation.mutate('reject')}
                >
                  <XCircle className="h-4 w-4" /> {isManual ? 'Discard draft' : 'Reject proposal'}
                </Button>
                <Button
                  variant="primary"
                  disabled={!canApprove || decideMutation.isPending}
                  onClick={() => decideMutation.mutate('approve')}
                >
                  <Check className="h-4 w-4" />{' '}
                  {decideMutation.isPending ? 'Applying…' : isManual ? (proposal.kind === 'forecast.save' ? 'Confirm & save forecast' : 'Confirm & save draft') : 'Approve changes'}
                </Button>
              </div>
            </>
          )}
        </Card>
      ) : (
        <Card className="p-5 text-xs">
          <div className="font-bold text-[#0B1120]">
            Decision Recorded: {proposal.status.toUpperCase()}
          </div>
          {destination && <Link className="mt-3 inline-block text-sm font-medium text-teal-700 underline" to={`/app/${workspaceId}/${destination}`}>View saved result</Link>}
          {(proposal.decided_by_name || proposal.decided_at || proposal.decision_reason) && (
            <div className="mt-1 text-slate-600">
              {proposal.decided_by_name} {formatDateTime(proposal.decided_at)} • {proposal.decision_reason ?? '—'}
            </div>
          )}
        </Card>
      )}
    </div>
  )
}
