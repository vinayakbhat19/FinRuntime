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
import { formatCurrency, formatDateTime, formatPeriodMonth, shortHash } from '@/lib/format'

export function ForecastDetailPage() {
  const { ws, id } = useParams<{ ws: string; id: string }>()
  const workspaceId = ws ?? DEFAULT_WORKSPACE_ID

  const { data: run, isLoading, isError, error } = useQuery({
    queryKey: ['forecast', workspaceId, id],
    queryFn: () => apiClient.getForecast(workspaceId, id ?? ''),
    enabled: Boolean(id),
  })

  if (isLoading) return <div className="h-64 animate-pulse rounded-2xl bg-slate-200" />
  if (isError || !run) {
    return (
      <InlineAlert tone="danger" title="Saved Forecast Not Found">
        {error instanceof Error ? error.message : 'Unable to load forecast run.'}
      </InlineAlert>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Saved Forecast: ${run.id}`}
        description={`Committed ${formatDateTime(run.created_at)} • Engine ${run.engine_version}`}
        badge={<StatusBadge tone="positive">Immutable Snapshot</StatusBadge>}
        actions={
          <Link to={`/app/${workspaceId}/analysis`}>
            <Button variant="secondary" size="sm">
              Back to Forecast Studio
            </Button>
          </Link>
        }
      />

      <Card className="grid gap-4 p-5 sm:grid-cols-4">
        <div>
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Opening Cash</div>
          <div className="mt-1 font-mono text-sm font-bold text-[#0B1120]">
            {formatCurrency(run.assumptions.opening_cash, run.currency)}
          </div>
        </div>
        <div>
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Inflow / Outflow</div>
          <div className="mt-1 font-mono text-xs text-slate-700">
            {formatCurrency(run.assumptions.monthly_cash_inflow, run.currency)} /{' '}
            {formatCurrency(run.assumptions.monthly_cash_outflow, run.currency)}
          </div>
        </div>
        <div>
          <div className="text-[11px] font-semibold text-slate-500 uppercase">Input Hash</div>
          <div className="mt-1 font-mono text-xs text-slate-700">{shortHash(run.input_hash)}</div>
        </div>
        <div>
          <div className="text-[11px] font-semibold text-slate-500 uppercase">
            Approval Proposal
          </div>
          <Link
            to={`/app/${workspaceId}/approvals/${run.proposal_id}`}
            className="mt-1 inline-block font-mono text-xs font-semibold text-teal-700 hover:underline"
          >
            {run.proposal_id}
          </Link>
        </div>
      </Card>

      <Card>
        <CardHeader title="Saved Projection Periods" />
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-[#FAF7F2] text-slate-600 uppercase">
                <th className="px-4 py-2.5 font-semibold">Mo</th>
                <th className="px-4 py-2.5 font-semibold">Period</th>
                <th className="px-4 py-2.5 text-right font-semibold">Inflow</th>
                <th className="px-4 py-2.5 text-right font-semibold">Outflow</th>
                <th className="px-4 py-2.5 text-right font-semibold">Net</th>
                <th className="px-4 py-2.5 text-right font-semibold">Closing Cash</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {run.periods.map((row) => (
                <tr key={row.month_index}>
                  <td className="px-4 py-2.5 font-mono text-slate-500">{row.month_index}</td>
                  <td className="px-4 py-2.5 text-[#0B1120]">{formatPeriodMonth(row.period)}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                    {formatCurrency(row.inflow, run.currency)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {formatCurrency(row.outflow, run.currency)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                    {formatCurrency(row.net_cash_flow, run.currency)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono font-bold tabular-nums text-[#0B1120]">
                    {formatCurrency(row.closing_cash, run.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}
