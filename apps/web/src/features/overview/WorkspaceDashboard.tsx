import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Banknote, ChartNoAxesCombined, ClipboardCheck, TrendingUp } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { apiClient } from '@/api/client'
import type { ActualRow, MeResponse, Proposal } from '@/api/types'
import { canReviewProposal, proposalActions, workspaceAccess, workspaceDestinationPath } from '@/components/workspaceNavigation'
import { Card, CardHeader, InlineAlert } from '@/design-system/primitives'
import { formatCurrency, formatDateTime, formatPeriodMonth } from '@/lib/format'

const INFLOW = '#246751'
const OUTFLOW = '#acbdb0'
const MONTHS = [6, 3, 1]

function sumMonthlyActuals(rows: ActualRow[]) {
  const totals = new Map<string, { period: string; inflow: number; outflow: number }>()
  for (const row of rows) {
    const amount = Number(row.amount)
    if (!Number.isFinite(amount)) continue
    const total = totals.get(row.period) ?? { period: row.period, inflow: 0, outflow: 0 }
    total[row.kind] += amount
    totals.set(row.period, total)
  }
  return [...totals.values()].sort((a, b) => a.period.localeCompare(b.period))
}

export function WorkspaceDashboard({
  workspaceId, me, pendingProposals,
}: {
  workspaceId: string
  me: MeResponse | null
  pendingProposals: Proposal[]
}) {
  const access = workspaceAccess(me)
  const [months, setMonths] = useState(6)
  const overview = useQuery({
    queryKey: ['overview', workspaceId],
    queryFn: () => apiClient.getOverview(workspaceId),
    enabled: access.overview,
  })
  const actuals = useQuery({
    queryKey: ['actuals', workspaceId],
    queryFn: () => apiClient.getActuals(workspaceId),
    enabled: access.overview,
  })
  const proposals = useQuery({
    queryKey: ['proposals', workspaceId],
    queryFn: () => apiClient.getProposals(workspaceId),
    enabled: access.approvals,
  })
  const audit = useQuery({
    queryKey: ['audit', workspaceId],
    queryFn: () => apiClient.getAuditEvents(workspaceId),
    enabled: access.activity,
  })

  const currency = overview.data?.currency ?? me?.workspace.currency ?? 'INR'
  const actualRows = sumMonthlyActuals(actuals.data ?? []).slice(-months)
  const stats = [
    { name: 'Opening cash', value: overview.data?.opening_cash, Icon: Banknote },
    { name: 'Monthly inflow', value: overview.data?.mtd_inflow, Icon: ArrowDownLeft },
    { name: 'Monthly outflow', value: overview.data?.mtd_outflow, Icon: ArrowUpRight },
    { name: 'Net cash flow', value: overview.data?.mtd_net, Icon: TrendingUp },
  ]
  const allProposals = proposals.data ?? []
  const applied = allProposals.filter((p) => p.status === 'executed').length
  const pending = allProposals.filter((p) => p.status === 'pending').length
  const groups = [
    { name: 'Pending', value: pending, color: '#be8a49' },
    { name: 'Applied', value: applied, color: INFLOW },
    { name: 'Closed', value: allProposals.length - pending - applied, color: '#b9c8c1' },
  ]
  const ready = pendingProposals.filter((p) => canReviewProposal(me, p) ||
    (p.approval_class === 'self_confirm' && proposalActions(me, p).includes('approve')))
  const reviewItems = [...(ready.length ? ready : pendingProposals)]
    .sort((a, b) => a.expires_at.localeCompare(b.expires_at)).slice(0, 4)
  const activityItems = [...(audit.data ?? [])]
    .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 4)
  const sectionLink = (id: string) => workspaceDestinationPath(workspaceId, id)

  return (
    <section aria-label="Workspace dashboard" className="space-y-4">
      {access.overview && (
        <>
          {overview.isError && <InlineAlert tone="danger" title="Cash summary unavailable">{overview.error.message}</InlineAlert>}
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {stats.map(({ name, value, Icon }) => (
              <Card key={name} className="min-w-0 border-[#dfe8e0] p-3 sm:p-4">
                <div className="flex items-start justify-between gap-1.5">
                  <span className="text-xs font-medium text-[#52665b] sm:text-sm">{name}</span>
                  <span className="rounded-lg bg-[#eaf3eb] p-1.5 text-[#245b48]">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                </div>
                <div className="mt-3 break-words text-base font-semibold tracking-tight text-[#162e24] tabular-nums sm:text-2xl">
                  {formatCurrency(value, currency)}
                </div>
                {overview.data?.as_of && <div className="mt-1 text-xs text-[#52665b]">{formatPeriodMonth(overview.data.as_of)}</div>}
              </Card>
            ))}
          </div>
        </>
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
        {access.overview && (
          <Card className="min-w-0 border-[#dfe8e0]">
            <CardHeader title="Cash activity" subtitle={`Approved monthly inflow and outflow · ${currency}`}
              action={<select aria-label="Cash activity period" value={months} onChange={(event) => setMonths(Number(event.target.value))}
                className="rounded-lg border border-[#dce5dd] bg-[#f7faf7] px-2 py-1.5 text-xs text-[#214737]">
                {MONTHS.map((count) => <option key={count} value={count}>{count === 1 ? 'Latest month' : `Last ${count} months`}</option>)}
              </select>} />
            {actualRows.length ? (
              <>
                <div className="flex gap-4 px-5 pb-1 text-xs text-[#52665b]">
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[#246751]" /> Inflow</span>
                  <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[#acbdb0]" /> Outflow</span>
                </div>
                <div className="h-56 min-w-0 px-2 pb-3 sm:h-64 sm:px-4" aria-hidden="true">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={actualRows} margin={{ top: 8, right: 8, left: 0, bottom: 4 }} barGap={3} maxBarSize={28}>
                      <CartesianGrid vertical={false} stroke="#e8ede8" />
                      <XAxis dataKey="period" tickFormatter={(period: string) => formatPeriodMonth(period).split(' ')[0]} axisLine={false} tickLine={false} fontSize={11} />
                      <YAxis width={42} axisLine={false} tickLine={false} fontSize={11} tickFormatter={(value: number) =>
                        new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 }).format(value)} />
                      <Tooltip labelFormatter={(value) => formatPeriodMonth(String(value))}
                        formatter={(value: number) => formatCurrency(value, currency)} />
                      <Bar dataKey="inflow" name="Inflow" fill={INFLOW} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                      <Bar dataKey="outflow" name="Outflow" fill={OUTFLOW} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </>
            ) : <p className="px-5 pb-6 text-sm text-[#52665b]">
              {actuals.isError ? 'Cash activity could not load.' : actuals.isLoading ? 'Loading approved actuals…' : 'No approved actuals yet.'}
            </p>}
          </Card>
        )}

        {access.approvals && (
          <Card className="min-w-0 border-[#dfe8e0]">
            <CardHeader title="Proposals by status" subtitle="Changes you can access" />
            {allProposals.length ? (
              <div className="grid items-center gap-2 px-5 pb-5 sm:grid-cols-2">
                <div className="relative mx-auto h-39 w-full max-w-44" aria-hidden="true">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={groups.filter((group) => group.value > 0)} dataKey="value" innerRadius="68%" outerRadius="91%"
                        paddingAngle={2} stroke="none" startAngle={90} endAngle={-270} isAnimationActive={false}>
                        {groups.filter((group) => group.value > 0).map((group) => <Cell key={group.name} fill={group.color} />)}
                      </Pie>
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
                    <strong className="text-2xl text-[#162e24]">{allProposals.length}</strong>
                    <span className="text-xs text-[#52665b]">Proposals</span>
                  </div>
                </div>
                <dl className="space-y-2">
                  {groups.map((group) => (
                    <div key={group.name} className="flex items-center justify-between gap-3 text-sm">
                      <dt className="flex items-center gap-2 text-[#52665b]">
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: group.color }} />{group.name}
                      </dt>
                      <dd className="font-semibold tabular-nums text-[#162e24]">{group.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ) : <p className="px-5 pb-6 text-sm text-[#52665b]">
              {proposals.isError ? 'Proposals could not load.' : proposals.isLoading ? 'Loading proposals…' : 'No proposals yet.'}
            </p>}
          </Card>
        )}
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
        {access.overview && (
          <Card className="min-w-0 border-[#dfe8e0]">
            <CardHeader title="Monthly cash summary" subtitle="Approved actuals by period"
              action={<Link to={sectionLink('budgets')} className="text-xs font-semibold text-[#245b48] hover:underline">Open budgets</Link>} />
            {actualRows.length ? (
              <div className="overflow-x-auto px-4 pb-4">
                <table className="w-full text-left text-xs tabular-nums sm:text-sm">
                  <thead className="bg-[#f0f5f0] text-[#52665b]">
                    <tr>{['Period', 'Inflow', 'Outflow', 'Net cash flow'].map((label, index) => (
                      <th scope="col" key={label} className={`px-2 py-2 font-medium ${index > 0 ? 'text-right' : ''}`}>{label}</th>
                    ))}</tr>
                  </thead>
                  <tbody className="divide-y divide-[#e9eeea]">
                    {actualRows.map((row) => (
                      <tr key={row.period}>
                        <th scope="row" className="whitespace-nowrap px-2 py-2.5 font-medium">{formatPeriodMonth(row.period)}</th>
                        <td className="whitespace-nowrap px-2 py-2.5 text-right">{formatCurrency(row.inflow, currency)}</td>
                        <td className="whitespace-nowrap px-2 py-2.5 text-right">{formatCurrency(row.outflow, currency)}</td>
                        <td className={`whitespace-nowrap px-2 py-2.5 text-right font-semibold ${row.inflow >= row.outflow ? 'text-[#245b48]' : 'text-rose-800'}`}>
                          {formatCurrency(row.inflow - row.outflow, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="px-5 pb-5 text-sm text-[#52665b]">Approved periods will appear here.</p>}
          </Card>
        )}
        {(access.approvals || access.activity) && <div className="min-w-0 space-y-4">
          {access.approvals && (
            <Card className="border-[#dfe8e0]">
              <CardHeader title={ready.length ? `Needs your review (${ready.length})` : 'Review deadlines'}
                action={<Link to={sectionLink('reviews')} className="text-xs font-semibold text-[#245b48] hover:underline">Review queue</Link>} />
              {reviewItems.length ? <ul className="divide-y divide-[#e9eeea] px-4 pb-3">
                {reviewItems.map((proposal) => (
                  <li key={proposal.id}>
                    <Link to={`/app/${workspaceId}/overview?review=${encodeURIComponent(proposal.id)}`}
                      className="flex items-start gap-2.5 rounded-md px-1 py-2.5 hover:bg-[#f0f5f0]">
                      <ClipboardCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#245b48]" aria-hidden="true" />
                      <span className="min-w-0 flex-1 break-words text-sm">{proposal.preview.summary}
                        <span className="mt-0.5 block text-xs text-[#52665b]">Due {formatDateTime(proposal.expires_at)}</span>
                      </span>
                      <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-[#245b48]" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul> : <p className="px-5 pb-5 text-sm text-[#52665b]">No pending reviews.</p>}
            </Card>
          )}
          {access.activity && (
            <Card className="border-[#dfe8e0]">
              <CardHeader title="Recent activity"
                action={<Link to={sectionLink('activity')} className="text-xs font-semibold text-[#245b48] hover:underline">View activity</Link>} />
              {activityItems.length ? <ul className="divide-y divide-[#e9eeea] px-4 pb-3">
                {activityItems.map((event) => (
                  <li key={event.id} className="flex items-start gap-2.5 px-1 py-2.5">
                    <ChartNoAxesCombined className="mt-0.5 h-4 w-4 shrink-0 text-[#245b48]" aria-hidden="true" />
                    <span className="min-w-0 break-words text-sm capitalize">{event.action.replace(/[._]/g, ' ')}
                      <time dateTime={event.created_at} className="mt-0.5 block text-xs normal-case text-[#52665b]">{formatDateTime(event.created_at)}</time>
                    </span>
                  </li>
                ))}
              </ul> : <p className="px-5 pb-5 text-sm text-[#52665b]">
                {audit.isError ? 'Activity could not load.' : audit.isLoading ? 'Loading activity…' : 'No activity recorded yet.'}
              </p>}
            </Card>
          )}
        </div>}
      </div>
    </section>
  )
}
