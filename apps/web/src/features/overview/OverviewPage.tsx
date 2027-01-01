import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowRight } from 'lucide-react'
import { apiClient } from '@/api/client'
import { DEFAULT_WORKSPACE_ID, useAuth } from '@/auth/AuthContext'
import { canReviewProposal, proposalActions, workspaceAccess } from '@/components/workspaceNavigation'
import { Card, CardHeader, InlineAlert, MetricTile, PageHeader } from '@/design-system/primitives'
import { formatCurrency, formatPeriodMonth } from '@/lib/format'
import { WorkspaceGuide } from './WorkspaceGuide'

const RANGES = [6, 3, 1] as const

export function OverviewPage() {
  const { ws } = useParams<{ ws: string }>()
  const workspaceId = ws ?? DEFAULT_WORKSPACE_ID
  const { me } = useAuth()
  const access = workspaceAccess(me)
  const [range, setRange] = useState<(typeof RANGES)[number]>(6)
  const overviewQuery = useQuery({
    queryKey: ['overview', workspaceId], queryFn: () => apiClient.getOverview(workspaceId),
  })
  const actualsQuery = useQuery({
    queryKey: ['actuals', workspaceId], queryFn: () => apiClient.getActuals(workspaceId),
  })
  const { data: proposals = [] } = useQuery({
    queryKey: ['proposals', workspaceId], queryFn: () => apiClient.getProposals(workspaceId),
    enabled: access.approvals,
  })

  if (overviewQuery.isLoading) return <div className="h-72 animate-pulse rounded-2xl bg-slate-100" />
  const overview = overviewQuery.data
  if (overviewQuery.isError || !overview) {
    return <InlineAlert tone="danger" title="Overview unavailable">{overviewQuery.error?.message}</InlineAlert>
  }

  const monthly = new Map<string, { period: string; Inflow: number; Outflow: number }>()
  for (const row of actualsQuery.data ?? []) {
    const entry = monthly.get(row.period) ?? { period: formatPeriodMonth(row.period), Inflow: 0, Outflow: 0 }
    if (row.kind === 'inflow') entry.Inflow += Number(row.amount)
    else entry.Outflow += Number(row.amount)
    monthly.set(row.period, entry)
  }
  const cashflow = [...monthly.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-range).map(([, value]) => value)
  const toReview = proposals.filter((proposal) => canReviewProposal(me, proposal))
  const drafts = proposals.filter((proposal) => proposal.approval_class === 'self_confirm' &&
    proposalActions(me, proposal).includes('approve'))
  const myPending = proposals.filter((proposal) => proposal.status === 'pending' && proposal.author_id === me?.user.id)
  const queue = [...toReview, ...drafts, ...myPending.filter((proposal) => !drafts.some((draft) => draft.id === proposal.id))]
  const base = `/app/${workspaceId}`

  return (
    <div className="space-y-5">
      <PageHeader title="Overview" />
        {queue.length > 0 && (
          <Card className="col-span-12">
            <CardHeader title={toReview.length || drafts.length ? 'Needs your attention' : 'Your pending proposals'}
              action={<Link to={`${base}/approvals`} className="type-caption font-medium hover:underline">View all</Link>} />
            <ul className="divide-y divide-slate-100">
              {queue.slice(0, 5).map((proposal) => (
                <li key={proposal.id}>
                  <Link to={`${base}/approvals/${proposal.id}`} className="flex items-center justify-between gap-2 px-5 py-3 hover:bg-slate-50">
                    <span className="min-w-0">
                      <span className="type-body block truncate font-medium">{proposal.preview.summary}</span>
                      <span className="type-caption text-slate-600">
                        {drafts.some((draft) => draft.id === proposal.id) ? 'Confirm your draft'
                          : toReview.some((review) => review.id === proposal.id)
                            ? proposal.origin === 'mcp' ? 'Review assistant proposal' : 'Review proposed change'
                            : 'Awaiting review'}
                      </span>
                    </span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
      {me && <WorkspaceGuide key={`${me.user.id}:${workspaceId}`} me={me} workspaceId={workspaceId}
        pendingReview={toReview.length} drafts={drafts.length} moduleCount={overview.active_modules_count}
        budgetVersion={overview.budget_version_no} savedForecast={Boolean(overview.latest_forecast_id)} />}
      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 md:col-span-4">
          <MetricTile label="Opening cash" value={formatCurrency(overview.opening_cash, overview.currency)} />
        </div>
        <div className="col-span-6 md:col-span-4">
          <MetricTile label="Monthly inflow" value={formatCurrency(overview.mtd_inflow, overview.currency)} tone="positive" />
        </div>
        <div className="col-span-6 md:col-span-4">
          <MetricTile label="Monthly outflow" value={formatCurrency(overview.mtd_outflow, overview.currency)} />
        </div>
      </div>

      <div className="grid grid-cols-12 items-start gap-5">
        <Card className="col-span-12">
          <CardHeader title="Cash flow"
            subtitle={overview.as_of ? `Through ${formatPeriodMonth(overview.as_of)} · ${overview.currency}` : undefined}
            action={monthly.size > 1 ? (
              <div className="type-caption inline-flex rounded-xl border border-slate-200 p-0.5" aria-label="Chart period">
                {RANGES.filter((months) => months === 1 || monthly.size >= months).map((months) => (
                  <button key={months} type="button" aria-pressed={range === months}
                    onClick={() => setRange(months)}
                    className={`rounded-lg px-2.5 py-1 ${range === months ? 'bg-slate-100 font-semibold' : 'text-slate-600'}`}>
                    {months === 1 ? '1 month' : `${months} months`}
                  </button>
                ))}
              </div>
            ) : undefined}
          />
          {cashflow.length > 0 ? (
            <div className="h-64 w-full px-4 py-4">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={cashflow} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" />
                  <XAxis dataKey="period" stroke="#64748B" fontSize={12} />
                  <YAxis stroke="#64748B" fontSize={12} />
                  <Tooltip formatter={(value: number) => formatCurrency(value, overview.currency)} />
                  <Area type="monotone" dataKey="Inflow" stroke="#0F766E" fill="#0F766E" fillOpacity={0.12} />
                  <Area type="monotone" dataKey="Outflow" stroke="#64748B" fill="#64748B" fillOpacity={0.08} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="px-5 py-8 text-sm text-slate-600">
            {actualsQuery.isLoading ? 'Loading actuals…' : actualsQuery.isError ? 'Cash flow could not load.' : 'No approved actuals yet.'}
          </p>}
        </Card>


      </div>
    </div>
  )
}
