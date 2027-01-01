import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { apiClient } from '@/api/client'
import { DEFAULT_WORKSPACE_ID } from '@/auth/AuthContext'
import {
  Button,
  Card,
  CardHeader,
  InlineAlert,
  PageHeader,
  StatusBadge,
} from '@/design-system/primitives'
import { formatDateTime } from '@/lib/format'

export function RecordDetailPage() {
  const { ws, key, record } = useParams<{ ws: string; key: string; record: string }>()
  const workspaceId = ws ?? DEFAULT_WORKSPACE_ID
  const moduleKey = key ?? 'vendor_requests'

  const { data: rec, isLoading, isError, error } = useQuery({
    queryKey: ['record', workspaceId, record],
    queryFn: () => apiClient.getRecord(workspaceId, record ?? ''),
    enabled: Boolean(record),
  })

  if (isLoading) return <div className="h-56 animate-pulse rounded-2xl bg-slate-200" />
  if (isError || !rec) {
    return (
      <InlineAlert tone="danger" title="Record Not Found">
        {error instanceof Error ? error.message : 'Unable to load record.'}
      </InlineAlert>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Record ${rec.id}`}
        description={`Module: ${rec.module_key} • Schema Rev ${rec.schema_revision_no} • Version ${rec.version}`}
        badge={<StatusBadge tone="teal">{rec.state}</StatusBadge>}
        actions={
          <Link to={`/app/${workspaceId}/m/${moduleKey}`}>
            <Button variant="secondary" size="sm">
              Back to {moduleKey}
            </Button>
          </Link>
        }
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Field Values" subtitle={`Created by ${rec.created_by}`} />
          <dl className="divide-y divide-slate-200 px-5">
            {Object.entries(rec.values).map(([k, v]) => (
              <div key={k} className="flex items-start justify-between gap-4 py-3 text-xs">
                <dt className="font-mono text-slate-600">{k}</dt>
                <dd className="text-right font-semibold text-[#0B1120]">{String(v ?? '—')}</dd>
              </div>
            ))}
          </dl>
        </Card>

        <Card>
          <CardHeader
            title="Rule Evaluation & Transitions"
            subtitle="Deterministic evaluation pinned to submission-time policy"
          />
          <div className="space-y-4 p-5 text-xs">
            {rec.latest_evaluation ? (
              <div className="rounded-xl border border-slate-300 bg-[#FAF7F2] p-3.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold text-[#0B1120]">
                    {rec.latest_evaluation.rule_key}
                  </span>
                  <StatusBadge
                    tone={
                      rec.latest_evaluation.outcome === 'allow'
                        ? 'positive'
                        : rec.latest_evaluation.outcome === 'block'
                          ? 'danger'
                          : 'warning'
                    }
                  >
                    {rec.latest_evaluation.outcome}
                  </StatusBadge>
                </div>
                <p className="mt-1.5 text-slate-700">{rec.latest_evaluation.reason}</p>
                <div className="mt-2 font-mono text-[11px] text-slate-500">
                  Engine: {rec.latest_evaluation.engine_version} •{' '}
                  {formatDateTime(rec.latest_evaluation.evaluated_at)}
                </div>
              </div>
            ) : (
              <div className="text-slate-600">No rule evaluation recorded yet.</div>
            )}

            <div>
              <div className="mb-2 font-bold text-slate-700">Transition History</div>
              {rec.transitions && rec.transitions.length > 0 ? (
                <div className="space-y-2">
                  {rec.transitions.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between rounded-xl border border-slate-300 bg-white px-3 py-2"
                    >
                      <span>
                        <span className="font-mono text-slate-500">{t.from_state}</span> →{' '}
                        <span className="font-mono font-semibold text-teal-700">{t.to_state}</span>
                      </span>
                      <span className="text-slate-600">
                        {t.actor_name} • {formatDateTime(t.created_at)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-slate-500">No state transitions recorded.</div>
              )}
            </div>
          </div>
        </Card>
      </div>
    </div>
  )
}
