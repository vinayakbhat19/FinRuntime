import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Lock, Unlock } from 'lucide-react'
import { apiClient } from '@/api/client'
import { DEFAULT_WORKSPACE_ID, useAuth } from '@/auth/AuthContext'
import {
  Button,
  Card,
  CardHeader,
  InlineAlert,
  PageHeader,
  StatusBadge,
} from '@/design-system/primitives'
import { createIdempotencyKey } from '@/lib/format'

export function AdminPage() {
  const { ws } = useParams<{ ws: string }>()
  const workspaceId = ws ?? DEFAULT_WORKSPACE_ID
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { me } = useAuth()

  const [freezeReason, setFreezeReason] = useState('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const freezeMutation = useMutation({
    mutationFn: () => apiClient.freezeWorkspace(workspaceId, freezeReason),
    onSuccess: () => {
      setErrorMsg(null)
      queryClient.invalidateQueries({ queryKey: ['me', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['audit', workspaceId] })
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Freeze failed.')
    },
  })

  const unfreezeProposalMutation = useMutation({
    mutationFn: () =>
      apiClient.createProposal(workspaceId, {
        kind: 'workspace.unfreeze',
        target_id: workspaceId,
        expected_target_version: me?.workspace.version ?? 1,
        payload: { mutation_frozen: false },
        reason: 'Containment resolved; request independent unfreeze review',
        idempotency_key: createIdempotencyKey('unfreeze'),
      }),
    onSuccess: (proposal) => {
      navigate(`/app/${workspaceId}/approvals/${proposal.id}`)
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Could not propose unfreeze.')
    },
  })

  const isOwner = me?.role_key === 'owner'
  const isFrozen = Boolean(me?.workspace.mutation_frozen)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workspace controls"
        badge={
          <StatusBadge tone={isFrozen ? 'danger' : 'positive'}>
            {isFrozen ? 'FROZEN' : 'ACTIVE'}
          </StatusBadge>
        }
      />

      {errorMsg && (
        <InlineAlert tone="danger" title="Request failed">
          {errorMsg}
        </InlineAlert>
      )}

      <div className="grid grid-cols-12 gap-5">
        <Card className="col-span-12 lg:col-span-8">
          <CardHeader
            title="Pause or resume changes"
            subtitle="Pause changes immediately. Resuming requires independent approval."
          />
          <div className="space-y-4 p-5">
            {!isFrozen ? (
              <>
                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-slate-700">Containment Reason</span>
                  <input
                    type="text"
                    value={freezeReason}
                    onChange={(e) => setFreezeReason(e.target.value)}
                    className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-1.5 text-sm text-[#0B1120]"
                  />
                </label>
                <Button
                  variant="danger"
                  disabled={!isOwner || !freezeReason.trim() || freezeMutation.isPending}
                  onClick={() => freezeMutation.mutate()}
                >
                  <Lock className="h-4 w-4" />{' '}
                  {freezeMutation.isPending ? 'Freezing...' : 'Pause changes'}
                </Button>
                {!isOwner && (
                  <p className="text-xs text-slate-600">
                    Only workspace owner can trigger an emergency freeze.
                  </p>
                )}
              </>
            ) : (
              <>
                <InlineAlert tone="warning" title="Workspace is Frozen">
                  Propose an unfreeze and have an independent reviewer approve it to resume
                  mutations.
                </InlineAlert>
                <Button
                  variant="primary"
                  disabled={!isOwner || unfreezeProposalMutation.isPending}
                  onClick={() => unfreezeProposalMutation.mutate()}
                >
                  <Unlock className="h-4 w-4" /> Request resumption
                </Button>
              </>
            )}
          </div>
        </Card>


      </div>
    </div>
  )
}
