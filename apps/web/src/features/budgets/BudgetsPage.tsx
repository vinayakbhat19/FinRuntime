import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { apiClient } from '@/api/client'
import { DEFAULT_WORKSPACE_ID } from '@/auth/AuthContext'
import {
  Card,
  CardHeader,
  InlineAlert,
  PageHeader,
  StatusBadge,
} from '@/design-system/primitives'
import { formatCurrency, formatDateTime, formatPercent, formatPeriodMonth } from '@/lib/format'

export function BudgetsPage() {
  const { ws } = useParams<{ ws: string }>()
  const workspaceId = ws ?? DEFAULT_WORKSPACE_ID

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['budget-variance', workspaceId],
    queryFn: () => apiClient.getBudgetVariance(workspaceId),
  })

  if (isLoading) {
    return <div className="h-64 animate-pulse rounded-2xl bg-white/70" />
  }

  if (isError || !data) {
    return (
      <InlineAlert tone="danger" title="Could not load budget variance">
        {error instanceof Error ? error.message : 'Server variance endpoint failed.'}
      </InlineAlert>
    )
  }

  const chartData = data.rows.map((r) => ({
    name: r.category_label,
    Planned: Number(r.planned_amount),
    Actual: Number(r.actual_amount),
  }))

  return (
    <div className="space-y-5">
      <PageHeader
        title="Budgets & Variance"
        description={data.budget_version
          ? `${data.budget_version.name} (v${data.budget_version.version_no})`
          : 'No approved budget'}
        badge={<StatusBadge tone="teal">As of {formatDateTime(data.as_of)}</StatusBadge>}
      />

      <Card>
        <CardHeader
          title="Planned vs Actual"
          subtitle={`${formatPeriodMonth(data.rows[0]?.period ?? '2026-12-01')} • ${data.currency}`}
        />
        <div className="h-72 w-full px-4 py-4">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 10, right: 20, left: 10, bottom: 10 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" />
              <XAxis dataKey="name" stroke="#64748B" fontSize={11} />
              <YAxis stroke="#64748B" fontSize={11} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#FFFFFF',
                  borderColor: '#E2E8F0',
                  borderRadius: '12px',
                  fontSize: '12px',
                }}
              />
              <Legend wrapperStyle={{ fontSize: '12px' }} />
              <Bar dataKey="Planned" fill="#94A3B8" radius={[6, 6, 0, 0]} />
              <Bar dataKey="Actual" fill="#0D9488" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <Card>
        <CardHeader title="Category Variance" />
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/70 text-slate-500 uppercase">
                <th className="px-4 py-3 font-semibold">Category</th>
                <th className="px-4 py-3 font-semibold">Kind</th>
                <th className="px-4 py-3 text-right font-semibold">Planned</th>
                <th className="px-4 py-3 text-right font-semibold">Actual</th>
                <th className="px-4 py-3 text-right font-semibold">Variance</th>
                <th className="px-4 py-3 text-right font-semibold">Variance %</th>
                <th className="px-4 py-3 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.rows.map((row) => (
                <tr key={`${row.period}-${row.category_key}`} className="hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-semibold text-[#0B1120]">{row.category_label}</td>
                  <td className="px-4 py-3">
                    <StatusBadge tone={row.kind === 'revenue' ? 'info' : 'neutral'}>
                      {row.kind}
                    </StatusBadge>
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                    {formatCurrency(row.planned_amount, data.currency)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums text-[#0B1120]">
                    {formatCurrency(row.actual_amount, data.currency)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                    {formatCurrency(row.variance_amount, data.currency)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                    {formatPercent(row.variance_pct)}
                  </td>
                  <td className="px-4 py-3">
                    {row.favorable === null ? (
                      <StatusBadge tone="neutral">N/A</StatusBadge>
                    ) : row.favorable ? (
                      <StatusBadge tone="positive">Favorable</StatusBadge>
                    ) : (
                      <StatusBadge tone="warning">Unfavorable</StatusBadge>
                    )}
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
