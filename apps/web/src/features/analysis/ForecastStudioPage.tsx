import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { apiClient } from '@/api/client'
import type { ForecastPreviewRequest, ForecastPreviewResponse } from '@/api/types'
import { DEFAULT_WORKSPACE_ID, useAuth } from '@/auth/AuthContext'
import {
  Button,
  Card,
  CardHeader,
  InlineAlert,
  MetricTile,
  PageHeader,
  StatusBadge,
} from '@/design-system/primitives'
import { createIdempotencyKey, formatCurrency, formatPeriodMonth, shortHash } from '@/lib/format'
import { ForecastFlowChart } from './ForecastFlowChart'

const DEFAULT_INPUTS: ForecastPreviewRequest = {
  opening_cash: '1000000.00',
  monthly_cash_inflow: '200000.00',
  monthly_cash_outflow: '300000.00',
  inflow_growth_rate: '0.10',
  outflow_growth_rate: '0.00',
  horizon_months: 6,
  currency: 'INR',
  period_start: '2027-01-01',
  source_snapshot_id: null,
}

export function ForecastStudioPage() {
  const { ws } = useParams<{ ws: string }>()
  const workspaceId = ws ?? DEFAULT_WORKSPACE_ID
  const navigate = useNavigate()
  const { me } = useAuth()

  const [inputs, setInputs] = useState<ForecastPreviewRequest>(DEFAULT_INPUTS)
  const [preview, setPreview] = useState<ForecastPreviewResponse | null>(null)
  const [saveReason, setSaveReason] = useState('Q1-Q2 deterministic cash runway projection')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const { data: savedRuns = [] } = useQuery({
    queryKey: ['forecasts', workspaceId],
    queryFn: () => apiClient.getForecasts(workspaceId),
  })

  const previewMutation = useMutation({
    mutationFn: (req: ForecastPreviewRequest) => apiClient.previewForecast(workspaceId, req),
    onSuccess: (res) => {
      setErrorMessage(null)
      setPreview(res)
    },
    onError: (err) => {
      setErrorMessage(err instanceof Error ? err.message : 'Preview validation failed.')
    },
  })

  const proposeMutation = useMutation({
    mutationFn: () =>
      apiClient.createProposal(workspaceId, {
        kind: 'forecast.save',
        target_id: null,
        expected_target_version: null,
        payload: {
          assumptions: preview?.inputs ?? inputs,
          preview_hash: preview?.preview_hash ?? null,
          engine_version: preview?.engine_version ?? null,
        },
        reason: saveReason.trim() || 'Save deterministic forecast run',
        idempotency_key: createIdempotencyKey('fc'),
      }),
    onSuccess: (proposal) => {
      navigate(`/app/${workspaceId}/approvals/${proposal.id}`)
    },
    onError: (err) => {
      setErrorMessage(err instanceof Error ? err.message : 'Could not create save proposal.')
    },
  })

  const canPropose = Boolean(me?.scopes.includes('forecast:propose')) && !me?.workspace.mutation_frozen

  return (
    <div className="space-y-6">
      <PageHeader
        title="Forecast Studio"
        badge={
          preview ? (
            <StatusBadge tone="warning">Unsaved Preview • {preview.engine_version}</StatusBadge>
          ) : (
            <StatusBadge tone="neutral">Ready to Preview</StatusBadge>
          )
        }
      />

      {errorMessage && (
        <InlineAlert tone="danger" title="Validation or Proposal Error">
          {errorMessage}
        </InlineAlert>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-4">
          <CardHeader title="Forecast assumptions" />
          <form
            className="space-y-3.5 p-5"
            onSubmit={(e) => {
              e.preventDefault()
              previewMutation.mutate(inputs)
            }}
          >
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700">Opening Cash (INR)</span>
              <input
                type="text"
                value={inputs.opening_cash}
                onChange={(e) => setInputs({ ...inputs, opening_cash: e.target.value })}
                className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-1.5 font-mono text-sm text-[#0B1120]"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Monthly Inflow</span>
                <input
                  type="text"
                  value={inputs.monthly_cash_inflow}
                  onChange={(e) => setInputs({ ...inputs, monthly_cash_inflow: e.target.value })}
                  className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-1.5 font-mono text-sm text-[#0B1120]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Monthly Outflow</span>
                <input
                  type="text"
                  value={inputs.monthly_cash_outflow}
                  onChange={(e) => setInputs({ ...inputs, monthly_cash_outflow: e.target.value })}
                  className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-1.5 font-mono text-sm text-[#0B1120]"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Inflow Growth (dec)</span>
                <input
                  type="text"
                  value={inputs.inflow_growth_rate}
                  onChange={(e) => setInputs({ ...inputs, inflow_growth_rate: e.target.value })}
                  className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-1.5 font-mono text-sm text-[#0B1120]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Outflow Growth (dec)</span>
                <input
                  type="text"
                  value={inputs.outflow_growth_rate}
                  onChange={(e) => setInputs({ ...inputs, outflow_growth_rate: e.target.value })}
                  className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-1.5 font-mono text-sm text-[#0B1120]"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Horizon (1–12 mo)</span>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={inputs.horizon_months}
                  onChange={(e) =>
                    setInputs({ ...inputs, horizon_months: Number(e.target.value) || 1 })
                  }
                  className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-1.5 font-mono text-sm text-[#0B1120]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Start Period</span>
                <input
                  type="date"
                  value={inputs.period_start}
                  onChange={(e) => setInputs({ ...inputs, period_start: e.target.value })}
                  className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-1.5 font-mono text-sm text-[#0B1120]"
                />
              </label>
            </div>

            <Button
              type="submit"
              variant="primary"
              className="w-full"
              disabled={previewMutation.isPending}
            >
              {previewMutation.isPending ? 'Computing Preview...' : 'Run Deterministic Preview'}
            </Button>
          </form>
        </Card>

        <div className="space-y-6 lg:col-span-8">
          {!preview ? (
            <Card className="flex flex-col items-center justify-center px-6 py-16 text-center">
              <h3 className="font-display text-sm font-bold text-[#0B1120]">No Active Preview</h3>
              <p className="mt-1 max-w-md text-xs text-slate-600">
                Adjust the explicit cash assumptions on the left and run a server-side deterministic
                preview. Review the result before saving a forecast.
              </p>
            </Card>
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-3">
                <MetricTile
                  label="Ending Cash (Horizon)"
                  value={formatCurrency(
                    preview.periods[preview.periods.length - 1]?.closing_cash,
                    preview.currency,
                  )}
                  tone={
                    Number(preview.periods[preview.periods.length - 1]?.closing_cash ?? 0) <= 0
                      ? 'danger'
                      : 'teal'
                  }
                />
                <MetricTile
                  label="Depletion Month"
                  value={
                    preview.depletion_month === null
                      ? 'Beyond horizon'
                      : `Month ${preview.depletion_month}`
                  }
                  tone={preview.depletion_month !== null ? 'danger' : 'positive'}
                />
                <MetricTile
                  label="Preview Hash"
                  value={shortHash(preview.preview_hash)}
                  meta={preview.engine_version}
                />
              </div>

              {preview.warnings.length > 0 && (
                <InlineAlert tone="warning" title="Model Assumptions & Exclusions">
                  <ul className="list-disc pl-4">
                    {preview.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </InlineAlert>
              )}

              <ForecastFlowChart
                periods={preview.periods}
                currency={preview.currency}
                engineVersion={preview.engine_version}
                depletionMonth={preview.depletion_month}
              />

              <Card>
                <CardHeader title="Period-by-Period Projection" />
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
                      {preview.periods.map((row) => (
                        <tr key={row.month_index}>
                          <td className="px-4 py-2.5 font-mono text-slate-500">
                            {row.month_index}
                          </td>
                          <td className="px-4 py-2.5 text-[#0B1120]">
                            {formatPeriodMonth(row.period)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                            {formatCurrency(row.inflow, preview.currency)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                            {formatCurrency(row.outflow, preview.currency)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700">
                            {formatCurrency(row.net_cash_flow, preview.currency)}
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right font-mono font-bold tabular-nums ${
                              row.shortfall ? 'text-red-700' : 'text-[#0B1120]'
                            }`}
                          >
                            {formatCurrency(row.closing_cash, preview.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>

              <Card className="p-5">
                <div className="flex flex-wrap items-end justify-between gap-4">
                  <label className="min-w-64 flex-1 space-y-1">
                    <span className="text-xs font-semibold text-slate-700">
                      Proposal Reason (for Audit Trail)
                    </span>
                    <input
                      type="text"
                      value={saveReason}
                      onChange={(e) => setSaveReason(e.target.value)}
                      className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-1.5 text-sm text-[#0B1120]"
                    />
                  </label>
                  <Button
                    variant="primary"
                    disabled={!canPropose || proposeMutation.isPending}
                    onClick={() => proposeMutation.mutate()}
                  >
                    {proposeMutation.isPending
                      ? 'Creating Proposal...'
                      : 'Review before saving'}
                  </Button>
                </div>
              </Card>
            </>
          )}
        </div>
      </div>

      <Card>
        <CardHeader
          title="Approved & Saved Forecast Runs"
        />
        <div className="divide-y divide-slate-200">
          {savedRuns.map((run) => (
            <Link
              key={run.id}
              to={`/app/${workspaceId}/forecasts/${run.id}`}
              className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-[#FAF7F2]"
            >
              <div>
                <div className="font-mono text-xs font-bold text-teal-700">{run.id}</div>
                <div className="text-xs text-slate-600">
                  Horizon: {run.assumptions.horizon_months} mo • Engine: {run.engine_version} •
                  Input Hash: {shortHash(run.input_hash)}
                </div>
              </div>
              <StatusBadge tone="positive">Saved Run</StatusBadge>
            </Link>
          ))}
        </div>
      </Card>
    </div>
  )
}
