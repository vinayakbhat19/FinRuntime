import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Blocks, Plus, Settings2 } from 'lucide-react'
import { apiClient } from '@/api/client'
import { DEFAULT_WORKSPACE_ID, useAuth } from '@/auth/AuthContext'
import {
  Button,
  Card,
  EmptyState,
  PageHeader,
  StatusBadge,
} from '@/design-system/primitives'

export function ModulesPage() {
  const { ws } = useParams<{ ws: string }>()
  const workspaceId = ws ?? DEFAULT_WORKSPACE_ID
  const { me } = useAuth()

  const { data: modules = [], isLoading } = useQuery({
    queryKey: ['modules', workspaceId],
    queryFn: () => apiClient.getModules(workspaceId),
  })

  const canProposeModule = Boolean(me?.scopes.includes('module:propose')) && !me?.workspace.mutation_frozen

  return (
    <div className="space-y-6">
      <PageHeader
        title="Modules"
        actions={
          canProposeModule && (
            <Link to={`/app/${workspaceId}/builder/new`}>
              <Button variant="primary" size="sm">
                <Plus className="h-4 w-4" /> New module
              </Button>
            </Link>
          )
        }
      />

      {isLoading ? (
        <div className="h-40 animate-pulse rounded-2xl bg-slate-200" />
      ) : modules.length === 0 ? (
        <EmptyState title="No published modules" />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {modules.map((mod) => (
            <Card key={mod.id} className="flex flex-col justify-between p-5">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Blocks className="h-4 w-4 text-teal-700" aria-hidden="true" />
                    <h2 className="font-display text-base font-bold text-[#0B1120]">{mod.label}</h2>
                  </div>
                  <StatusBadge tone="positive">Rev {mod.revision_no}</StatusBadge>
                </div>
                <div className="text-xs text-slate-600">
                  {mod.record_count !== undefined && `${mod.record_count} persisted records • `}Version {mod.version}
                </div>
              </div>

              <div className="mt-5 flex items-center gap-2 border-t border-slate-200 pt-4">
                <Link to={`/app/${workspaceId}/m/${mod.key}`}>
                  <Button variant="primary" size="sm">
                    Records
                  </Button>
                </Link>
                {canProposeModule && (
                  <Link to={`/app/${workspaceId}/builder/${mod.key}`}>
                    <Button variant="secondary" size="sm">
                      <Settings2 className="h-3.5 w-3.5" /> Edit Schema
                    </Button>
                  </Link>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
