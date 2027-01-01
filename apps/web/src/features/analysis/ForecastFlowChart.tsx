import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import type { ForecastPeriodRow } from '@/api/types'
import { formatCurrency, formatPeriodMonth } from '@/lib/format'

export function ForecastFlowChart({
  periods,
  currency,
  engineVersion,
  depletionMonth,
}: {
  periods: ForecastPeriodRow[]
  currency: string
  engineVersion: string
  depletionMonth: number | null
}) {
  const clipId = useId()
  const gradClosingId = useId()
  const gradInflowId = useId()
  const gradOutflowId = useId()

  const [progress, setProgress] = useState(0)
  const [isPlaying, setIsPlaying] = useState(true)
  const [playKey, setPlayKey] = useState(0)
  const svgRef = useRef<SVGSVGElement>(null)

  const totalMonths = periods.length

  // Auto-play progressive reveal when periods or playKey change
  useEffect(() => {
    if (totalMonths === 0) return
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

    if (reduced) {
      setProgress(1)
      setIsPlaying(false)
      return
    }

    setProgress(0)
    setIsPlaying(true)
    let raf = 0
    const duration = 1600
    const start = performance.now()

    const tick = (now: number) => {
      const raw = Math.min(1, (now - start) / duration)
      // Smooth cubic ease-out
      const eased = 1 - Math.pow(1 - raw, 3)
      setProgress(eased)
      if (raw < 1) {
        raf = window.requestAnimationFrame(tick)
      } else {
        setIsPlaying(false)
      }
    }

    raf = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(raf)
  }, [totalMonths, playKey, periods])

  const activeIndex = useMemo(() => {
    if (totalMonths <= 1) return 0
    return Math.min(totalMonths - 1, Math.max(0, Math.round(progress * (totalMonths - 1))))
  }, [progress, totalMonths])

  const activeRow = periods[activeIndex] ?? periods[0]

  // SVG coordinate space
  const width = 620
  const height = 240
  const padLeft = 42
  const padRight = 16
  const padTop = 36
  const padBottom = 28
  const plotW = width - padLeft - padRight
  const plotH = height - padTop - padBottom

  const { maxVal, minVal } = useMemo(() => {
    let max = 0
    let min = 0
    periods.forEach((p) => {
      const vals = [Number(p.closing_cash), Number(p.inflow), Number(p.outflow)]
      vals.forEach((v) => {
        if (v > max) max = v
        if (v < min) min = v
      })
    })
    if (max === min) max = min + 100
    return { maxVal: max * 1.08, minVal: Math.min(0, min) }
  }, [periods])

  const xFor = (idx: number) => {
    if (totalMonths <= 1) return padLeft + plotW
    return padLeft + (idx / (totalMonths - 1)) * plotW
  }

  const yFor = (val: number) => {
    const ratio = (val - minVal) / (maxVal - minVal || 1)
    return padTop + plotH - ratio * plotH
  }

  const buildAreaPath = (values: number[]) => {
    if (values.length === 0) return ''
    const baseY = yFor(Math.max(0, minVal))
    const pts = values.map((v, i) => `${xFor(i).toFixed(1)},${yFor(v).toFixed(1)}`)
    return `M ${xFor(0).toFixed(1)},${baseY.toFixed(1)} L ${pts.join(' L ')} L ${xFor(
      values.length - 1,
    ).toFixed(1)},${baseY.toFixed(1)} Z`
  }

  const buildLinePath = (values: number[]) => {
    if (values.length === 0) return ''
    return values
      .map((v, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)},${yFor(v).toFixed(1)}`)
      .join(' ')
  }

  const closingVals = periods.map((p) => Number(p.closing_cash))
  const inflowVals = periods.map((p) => Number(p.inflow))
  const outflowVals = periods.map((p) => Number(p.outflow))

  const playheadX =
    totalMonths <= 1 ? xFor(0) : padLeft + progress * plotW

  const handleScrub = (clientX: number) => {
    const svg = svgRef.current
    if (!svg) return
    const rect = svg.getBoundingClientRect()
    const relX = ((clientX - rect.left) / rect.width) * width
    const clamped = Math.min(1, Math.max(0, (relX - padLeft) / plotW))
    setIsPlaying(false)
    setProgress(clamped)
  }

  if (!activeRow) return null

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 text-[#111315]">
      {/* Header: Title + Live MONTH X / N Counter */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="type-caption font-medium text-slate-500">
            Deterministic cashflow
          </div>
          <div className="type-h2 mt-0.5 text-[#111315]">Cumulative forecast</div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setPlayKey((k) => k + 1)}
            title="Replay animation"
            aria-label="Replay forecast animation"
            className="btn-spring type-caption inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1 font-medium text-slate-600 hover:bg-slate-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Replay
          </button>

          <div className="text-right">
            <div className="type-caption font-mono text-slate-400 uppercase">Month</div>
            <div className="font-mono text-2xl font-bold tabular-nums text-[#111315]">
              {activeRow.month_index}
              <span className="text-sm font-normal text-slate-400"> / {totalMonths}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Main Chart + Right Live Legend */}
      <div className="mt-4 grid grid-cols-12 items-center gap-4">
        <div className="col-span-12 lg:col-span-9">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${width} ${height}`}
            className="h-60 w-full cursor-ew-resize select-none"
            onPointerDown={(e) => handleScrub(e.clientX)}
            onPointerMove={(e) => {
              if (e.buttons === 1) handleScrub(e.clientX)
            }}
          >
            <defs>
              <clipPath id={clipId}>
                <rect x={0} y={0} width={Math.max(padLeft, playheadX)} height={height} />
              </clipPath>
              <linearGradient id={gradClosingId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0D9488" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#0D9488" stopOpacity="0.03" />
              </linearGradient>
              <linearGradient id={gradInflowId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#4F46E5" stopOpacity="0.48" />
                <stop offset="100%" stopColor="#4F46E5" stopOpacity="0.08" />
              </linearGradient>
              <linearGradient id={gradOutflowId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#3730A3" stopOpacity="0.82" />
                <stop offset="100%" stopColor="#312E81" stopOpacity="0.55" />
              </linearGradient>
            </defs>

            {/* Horizontal Grid Lines */}
            {[0.25, 0.5, 0.75, 1].map((t) => {
              const y = padTop + plotH * (1 - t)
              return (
                <line
                  key={t}
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke="#E2E8F0"
                  strokeDasharray="3 3"
                />
              )
            })}

            {/* X-axis ticks (1..N) */}
            {periods.map((p, idx) => (
              <text
                key={p.month_index}
                x={xFor(idx)}
                y={height - 8}
                textAnchor="middle"
                className="fill-slate-400 font-mono text-[10px]"
              >
                {p.month_index}
              </text>
            ))}

            {/* Progressive Clipped Layers */}
            <g clipPath={`url(#${clipId})`}>
              <path d={buildAreaPath(closingVals)} fill={`url(#${gradClosingId})`} />
              <path
                d={buildLinePath(closingVals)}
                fill="none"
                stroke="#0D9488"
                strokeWidth="2"
              />

              <path d={buildAreaPath(inflowVals)} fill={`url(#${gradInflowId})`} />
              <path
                d={buildLinePath(inflowVals)}
                fill="none"
                stroke="#4F46E5"
                strokeWidth="1.75"
              />

              <path d={buildAreaPath(outflowVals)} fill={`url(#${gradOutflowId})`} />
              <path
                d={buildLinePath(outflowVals)}
                fill="none"
                stroke="#312E81"
                strokeWidth="1.75"
              />
            </g>

            {/* Playhead Line & Floating Period Pill */}
            <line
              x1={playheadX}
              y1={24}
              x2={playheadX}
              y2={height - padBottom}
              stroke="#111315"
              strokeWidth="1.25"
            />
            <g transform={`translate(${Math.min(width - 42, Math.max(42, playheadX))}, 12)`}>
              <rect x="-34" y="-11" width="68" height="20" rx="10" fill="#111315" />
              <text
                x="0"
                y="2.5"
                textAnchor="middle"
                className="fill-white font-mono text-[10px] font-semibold"
              >
                {formatPeriodMonth(activeRow.period)}
              </text>
            </g>

            {/* Active Closing Cash Dot */}
            <circle
              cx={xFor(activeIndex)}
              cy={yFor(Number(activeRow.closing_cash))}
              r="4"
              fill="#0D9488"
              stroke="#FFFFFF"
              strokeWidth="1.5"
            />

            {/* Shortfall Callout if Depletion Reached */}
            {depletionMonth !== null && activeRow.month_index >= depletionMonth && (
              <g transform={`translate(${Math.min(width - 130, xFor(activeIndex) - 60)}, 42)`}>
                <rect x="0" y="0" width="128" height="24" rx="8" fill="#FEE2E2" stroke="#EF4444" />
                <text
                  x="64"
                  y="15.5"
                  textAnchor="middle"
                  className="fill-red-800 text-[10px] font-semibold"
                >
                  Shortfall at Month {depletionMonth}
                </text>
              </g>
            )}
          </svg>
        </div>

        {/* Right Live Tabular Legend */}
        <div className="col-span-12 space-y-3 border-t border-slate-100 pt-3 lg:col-span-3 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-4">
          <div>
            <div className="type-caption flex items-center gap-1.5 text-slate-500">
              <span className="h-2 w-2 rounded-full bg-[#0D9488]" />
              Closing Cash
            </div>
            <div className="font-mono text-sm font-bold tabular-nums text-[#111315]">
              {formatCurrency(activeRow.closing_cash, currency)}
            </div>
          </div>

          <div>
            <div className="type-caption flex items-center gap-1.5 text-slate-500">
              <span className="h-2 w-2 rounded-full bg-[#4F46E5]" />
              Inflow
            </div>
            <div className="font-mono text-sm font-semibold tabular-nums text-emerald-700">
              {formatCurrency(activeRow.inflow, currency)}
            </div>
          </div>

          <div>
            <div className="type-caption flex items-center gap-1.5 text-slate-500">
              <span className="h-2 w-2 rounded-full bg-[#312E81]" />
              Outflow
            </div>
            <div className="font-mono text-sm font-semibold tabular-nums text-slate-700">
              {formatCurrency(activeRow.outflow, currency)}
            </div>
          </div>

          <div>
            <div className="type-caption text-slate-500">Net Cash Flow</div>
            <div className="font-mono text-sm font-semibold tabular-nums text-[#111315]">
              {formatCurrency(activeRow.net_cash_flow, currency)}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Status Footer */}
      <div className="type-caption mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-slate-500">
        <span>
          {isPlaying || progress < 1
            ? `Projecting Month ${activeRow.month_index} of ${totalMonths} • ${engineVersion}`
            : `✓ Projection complete, ending cash ${formatCurrency(
                periods[periods.length - 1].closing_cash,
                currency,
              )}`}
        </span>
        <span className="font-mono">Drag chart to scrub</span>
      </div>
    </div>
  )
}
