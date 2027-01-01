import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { apiClient } from '@/api/client'
import type { PolicySummary } from '@/api/types'
import { DEFAULT_WORKSPACE_ID, useAuth } from '@/auth/AuthContext'
import {
  Button,
  Card,
  CardHeader,
  InlineAlert,
  PageHeader,
  StatusBadge,
} from '@/design-system/primitives'
import { createIdempotencyKey, formatCurrency, formatDateTime } from '@/lib/format'

export function PoliciesPage() {
  const { ws } = useParams<{ ws: string }>()
  const workspaceId = ws ?? DEFAULT_WORKSPACE_ID
  const navigate = useNavigate()
  const { me } = useAuth()

  const { data: policies = [], isLoading } = useQuery({
    queryKey: ['policies', workspaceId],
    queryFn: () => apiClient.getPolicies(workspaceId),
  })

  const [editing, setEditing] = useState<PolicySummary | null>(null)
  const [threshold, setThreshold] = useState('')
  const [reason, setReason] = useState('Update internal review threshold')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const proposeMutation = useMutation({
    mutationFn: (pol: PolicySummary) =>
      apiClient.createProposal(workspaceId, {
        kind: 'policy.update',
        target_id: pol.id,
        expected_target_version: pol.version,
        payload: {
          threshold: threshold.trim(),
          currency: pol.definition.currency ?? 'INR',
          required_role: pol.definition.required_role ?? 'reviewer',
        },
        reason: reason.trim() || 'Policy threshold update',
        idempotency_key: createIdempotencyKey('pol'),
      }),
    onSuccess: (proposal) => {
      navigate(`/app/${workspaceId}/approvals/${proposal.id}`)
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Could not propose policy update.')
    },
  })

  const canPropose = Boolean(me?.scopes.includes('policy:propose')) && !me?.workspace.mutation_frozen

  if (isLoading) return <div className="h-48 animate-pulse rounded-2xl bg-slate-200" />

  return (
    <div className="space-y-6">
      <PageHeader title="Governance Policies" />

      {errorMsg && (
        <InlineAlert tone="danger" title="Policy Proposal Error">
          {errorMsg}
        </InlineAlert>
      )}

      {editing && (
        <Card>
          <CardHeader
            title={`Propose Update: ${editing.label}`}
            subtitle={`Current version v${editing.version} • Revision ${editing.active_revision_no}`}
          />
          <form
            className="space-y-4 p-5"
            onSubmit={(e) => {
              e.preventDefault()
              proposeMutation.mutate(editing)
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">
                  New Threshold ({editing.definition.currency ?? 'INR'})
                </span>
                <input
                  type="text"
                  required
                  value={threshold}
                  onChange={(e) => setThreshold(e.target.value)}
                  className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-1.5 font-mono text-sm text-[#0B1120]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Reason</span>
                <input
                  type="text"
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-1.5 text-sm text-[#0B1120]"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={proposeMutation.isPending}>
                {proposeMutation.isPending ? 'Submitting...' : 'Submit Policy Proposal'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <div className="grid gap-4">
        {policies.map((pol) => (
          <Card key={pol.id} className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <h2 className="font-display text-base font-bold text-[#0B1120]">{pol.label}</h2>
                  <StatusBadge tone="positive">v{pol.version}</StatusBadge>
                  <StatusBadge tone="teal">Rev {pol.active_revision_no}</StatusBadge>
                </div>
                <div className="font-mono text-xs text-slate-600">
                  key: {pol.key} • scope: {pol.scope_type}
                </div>
                {pol.definition.description && (
                  <p className="text-xs text-slate-700">{String(pol.definition.description)}</p>
                )}
                <div className="pt-1 font-mono text-sm font-bold text-teal-800">
                  Active Threshold:{' '}
                  {formatCurrency(
                    String(pol.definition.threshold ?? '0'),
                    String(pol.definition.currency ?? 'INR'),
                  )}
                </div>
                <div className="text-[11px] text-slate-500">
                  Updated {formatDateTime(pol.updated_at)}
                </div>
              </div>

              {canPropose && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setEditing(pol)
                    setThreshold(String(pol.definition.threshold ?? '10000.00'))
                  }}
                >
                  Propose Threshold Change
                </Button>
              )}
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}
