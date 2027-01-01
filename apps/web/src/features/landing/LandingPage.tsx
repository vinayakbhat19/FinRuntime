import { Link } from 'react-router-dom'
import { ArrowRight, ShieldCheck } from 'lucide-react'
import { IS_DEV_FIXTURES_ENABLED } from '@/api/client'
import { DEFAULT_WORKSPACE_ID, useAuth } from '@/auth/AuthContext'

function MosaicCard({
  title,
  value,
  sub,
  accent,
}: {
  title: string
  value: string
  sub?: string
  accent?: 'teal' | 'amber' | 'dark' | 'slate'
}) {
  const barColor =
    accent === 'teal'
      ? 'bg-emerald-500'
      : accent === 'amber'
        ? 'bg-amber-400'
        : accent === 'dark'
          ? 'bg-[#111315]'
          : 'bg-indigo-500'

  return (
    <div className="w-56 rounded-2xl border border-slate-200/90 bg-white/95 p-4 shadow-[0_8px_24px_rgba(17,19,21,0.06)]">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-slate-400">{title}</span>
        <span className={`h-2 w-2 rounded-full ${barColor}`} />
      </div>
      <div className="mt-2 font-mono text-lg font-bold tracking-tight text-[#111315]">
        {value}
      </div>
      {sub && <div className="mt-1 text-[11px] text-slate-500">{sub}</div>}
      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
        <div className={`h-full w-2/3 rounded-full ${barColor} opacity-80`} />
      </div>
    </div>
  )
}

function MosaicColumn({
  direction,
  items,
}: {
  direction: 'up' | 'down'
  items: Array<{ title: string; value: string; sub?: string; accent?: 'teal' | 'amber' | 'dark' | 'slate' }>
}) {
  const doubled = [...items, ...items]
  return (
    <div className="flex flex-col gap-4 overflow-hidden">
      <div className={direction === 'up' ? 'animate-mosaic-up flex flex-col gap-4' : 'animate-mosaic-down flex flex-col gap-4'}>
        {doubled.map((item, idx) => (
          <MosaicCard key={idx} {...item} />
        ))}
      </div>
    </div>
  )
}

const COL_1 = [
  { title: 'Approved Cash', value: '₹10,00,000', sub: 'Actual Set v3', accent: 'teal' as const },
  { title: 'Vendor Requests', value: '2 active', sub: 'Schema rev 1', accent: 'slate' as const },
  { title: 'Proposal #001', value: '₹15,000', sub: 'Claude MCP • Pending', accent: 'amber' as const },
]

const COL_2 = [
  { title: 'MTD Inflow', value: '₹6,25,000', sub: '+4.17% vs plan', accent: 'teal' as const },
  { title: 'Forecast Run', value: '₹7,62,000', sub: 'Month 3 closing', accent: 'dark' as const },
  { title: 'Policy Rule', value: 'spend_review', sub: 'Independent review', accent: 'slate' as const },
]

const COL_3 = [
  { title: 'MTD Outflow', value: '₹4,33,500', sub: 'Committed actuals', accent: 'slate' as const },
  { title: 'Audit Trail', value: 'SHA-256', sub: 'Append-only log', accent: 'dark' as const },
  { title: 'Budget Plan', value: 'FY26-H2', sub: 'Version 2 live', accent: 'teal' as const },
]

const COL_4 = [
  { title: 'Remote MCP', value: 'Scoped', sub: 'Read + Propose only', accent: 'teal' as const },
  { title: 'Manual Parity', value: '100%', sub: 'Works without AI', accent: 'dark' as const },
  { title: 'Approvals', value: 'Atomic', sub: 'Exact payload hash', accent: 'amber' as const },
]

export function LandingPage() {
  const { isAuthenticated } = useAuth()
  const workspace = isAuthenticated
    ? IS_DEV_FIXTURES_ENABLED
      ? `/app/${DEFAULT_WORKSPACE_ID}`
      : '/onboarding'
    : '/login'

  return (
    <div className="relative flex min-h-screen flex-col justify-between overflow-hidden bg-[#F7F8FA] text-[#111315]">
      {/* Angled Drifting Card Mosaic Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden"
      >
        <div className="grid -rotate-12 scale-110 grid-cols-2 gap-4 opacity-85 sm:grid-cols-4">
          <MosaicColumn direction="up" items={COL_1} />
          <MosaicColumn direction="down" items={COL_2} />
          <div className="hidden sm:block">
            <MosaicColumn direction="up" items={COL_3} />
          </div>
          <div className="hidden sm:block">
            <MosaicColumn direction="down" items={COL_4} />
          </div>
        </div>
      </div>

      {/* Soft Center Radial Scrim for Effortless Readability */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 50%, rgba(247,248,250,0.96) 0%, rgba(247,248,250,0.88) 32%, rgba(247,248,250,0.35) 65%, rgba(247,248,250,0.12) 100%)',
        }}
      />

      {/* Minimal Top Header */}
      <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-5">
        <Link to="/" className="inline-flex items-center gap-2 font-semibold text-[#111315]">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
          <span className="type-body font-semibold">FinRuntime</span>
        </Link>

        <nav aria-label="Account" className="flex items-center gap-4">
          {!isAuthenticated && (
            <Link to="/login" className="type-caption font-medium text-slate-700 hover:text-[#111315]">
              Sign in
            </Link>
          )}
          {!isAuthenticated && (
            <Link
              to="/signup"
              className="btn-spring type-caption rounded-full border border-slate-200 bg-white px-4 py-1.5 font-medium text-[#111315] shadow-xs hover:bg-slate-50"
            >
              Sign up
            </Link>
          )}
        </nav>
      </header>

      {/* Center Hero */}
      <main className="relative z-10 mx-auto flex max-w-2xl flex-col items-center px-6 py-16 text-center">
        <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white/95 px-3 py-1 shadow-xs">
          <span className="rounded-full bg-[#111315] px-2 py-0.5 text-[10px] font-semibold text-white">
            New
          </span>
          <span className="type-caption font-medium text-slate-600">
            One workspace for modules, budgets, and approvals
          </span>
        </div>

        <h1 className="type-display text-[#111315]">
          All finance,
          <br />
          in one place
        </h1>

        <p className="type-body mt-4 max-w-md text-slate-600">
          FinRuntime keeps your modules, budgets, deterministic forecasts, and human approvals on
          one calm canvas.
        </p>

        <div className="mt-7 flex flex-wrap items-center justify-center gap-4">
          <Link
            to={workspace}
            className="btn-spring type-caption inline-flex items-center gap-2 rounded-full bg-[#111315] px-6 py-3 font-medium text-white shadow-md hover:bg-slate-800"
          >
            Open workspace <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          <Link
            to="/login"
            className="type-caption font-medium text-slate-600 hover:text-[#111315]"
          >
            Synthetic INR Demo
          </Link>
        </div>
      </main>

      <div className="relative z-10 h-8" />
    </div>
  )
}
