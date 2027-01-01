import { useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link2Off, ShieldCheck } from 'lucide-react'
import { apiClient } from '@/api/client'
import { DEFAULT_WORKSPACE_ID, useAuth } from '@/auth/AuthContext'
import {
  Button,
  InlineAlert,
  Card,
  CardHeader,
  PageHeader,
  StatusBadge,
} from '@/design-system/primitives'
import { formatDateTime } from '@/lib/format'

export function ConnectionsPage() {
  const { ws } = useParams<{ ws: string }>()
  const workspaceId = ws ?? DEFAULT_WORKSPACE_ID
  const queryClient = useQueryClient()
  const { me } = useAuth()

  const { data: connections = [], isLoading, error } = useQuery({
    queryKey: ['connections', workspaceId],
    queryFn: () => apiClient.getConnections(workspaceId),
  })

  const revokeMutation = useMutation({
    mutationFn: (id: string) => apiClient.revokeConnection(workspaceId, id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['connections', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['proposals', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['overview', workspaceId] })
      queryClient.invalidateQueries({ queryKey: ['audit', workspaceId] })
    },
  })

  const canManage = me?.scopes.includes('connection:manage') || me?.role_key === 'owner'

  if (isLoading) return <div className="h-48 animate-pulse rounded-2xl bg-white/70" />

  return (
    <div className="space-y-5">
      <PageHeader title="Assistant access" />
      {(error || revokeMutation.error) && (
        <InlineAlert tone="danger" title="Connector request failed">
          {(error ?? revokeMutation.error)?.message}
        </InlineAlert>
      )}

      <Card>
        <CardHeader title="Connections" />
        {!connections.length && !error && <p className="px-5 py-6 text-sm text-slate-600">No assistants connected.</p>}
        <div className="divide-y divide-slate-100">
          {connections.map((conn) => (
            <div
              key={conn.id}
              className="flex flex-wrap items-start justify-between gap-4 p-5"
            >
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-teal-700" aria-hidden="true" />
                  <span className="text-sm font-bold text-[#0B1120]">{conn.client_label}</span>
                  <StatusBadge
                    tone={
                      conn.status === 'active'
                        ? 'positive'
                        : conn.status === 'revoked'
                          ? 'danger'
                          : 'neutral'
                    }
                  >
                    {conn.status}
                  </StatusBadge>
                </div>

                <details className="text-xs text-slate-600">
                  <summary className="cursor-pointer">Connection details</summary>
                  <p className="mt-2 break-all font-mono">{conn.mcp_endpoint}</p>
                  <ul className="mt-2 flex flex-wrap gap-1.5">
                    {conn.scopes.map((scope) => (
                      <li key={scope} className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono">{scope}</li>
                    ))}
                  </ul>
                </details>

                <div className="text-xs text-slate-400">
                  Last used: {formatDateTime(conn.last_used_at)} • Expires:{' '}
                  {formatDateTime(conn.expires_at)}
                </div>
              </div>

              {conn.status === 'active' && canManage && (
                <Button
                  variant="danger"
                  size="sm"
                  disabled={revokeMutation.isPending}
                  onClick={() => revokeMutation.mutate(conn.id)}
                >
                  <Link2Off className="h-3.5 w-3.5" /> Revoke Access
                </Button>
              )}
            </div>
          ))}
        </div>
      </Card>
    </div>
  )
}
