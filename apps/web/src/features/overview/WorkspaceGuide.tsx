import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight, BarChart3, Blocks, CheckSquare, CircleHelp, Link2,
  ListChecks, Scale, Settings, ShieldAlert, TrendingUp,
} from 'lucide-react'
import type { MeResponse } from '@/api/types'
import { workspaceAccess } from '@/components/workspaceNavigation'
import { Card, CardHeader } from '@/design-system/primitives'

export function WorkspaceGuide({
  me, workspaceId, moduleCount, budgetVersion, savedForecast, pendingReview, drafts,
}: {
  me: MeResponse
  workspaceId: string
  moduleCount: number
  budgetVersion?: number
  savedForecast: boolean
  pendingReview: number
  drafts: number
}) {
  const access = workspaceAccess(me)
  const key = `finruntime:dashboard-guide:${me.user.id}:${workspaceId}`
  const [guideOpen, setGuideOpen] = useState(() => {
    try {
      return localStorage.getItem(key) !== 'hidden'
    } catch {
      return true
    }
  })
  const toggleGuide = () => {
    try {
      localStorage.setItem(key, guideOpen ? 'hidden' : 'shown')
    } catch {
      // The guide remains available for this visit.
    }
    setGuideOpen(!guideOpen)
  }

  const tools = [
    { label: 'Modules', path: 'modules', icon: Blocks, show: access.modules,
      guide: 'Open a workflow or start a new draft record.', status: `${moduleCount} published` },
    { label: 'Forecasts', path: 'analysis', icon: TrendingUp, show: access.forecasts,
      guide: 'Preview future cash flow before saving a forecast.', status: savedForecast ? 'Saved forecasts' : null },
    { label: 'Budgets', path: 'budgets', icon: BarChart3, show: access.budgets,
      guide: 'Compare approved budgets against actuals.', status: budgetVersion ? `Version ${budgetVersion}` : null },
    { label: 'Reviews', path: 'approvals', icon: CheckSquare, show: access.approvals,
      guide: 'Open assistant proposals, your drafts, and past decisions.',
      status: pendingReview ? `${pendingReview} to review` : drafts ? `${drafts} to confirm` : null },
    { label: 'Policies', path: 'policies', icon: Scale, show: access.policies,
      guide: 'View the rules your team uses to review requests.', status: null },
    { label: 'Assistant access', path: 'connections', icon: Link2, show: access.connections,
      guide: 'See connected assistants and manage their access.', status: null },
    { label: 'Audit log', path: 'activity', icon: ListChecks, show: access.activity,
      guide: 'See who proposed, reviewed, or applied a change.', status: null },
    { label: 'Settings', path: 'settings', icon: Settings, show: access.settings,
      guide: 'Check your role and workspace details.', status: null },
    { label: 'Workspace controls', path: 'admin', icon: ShieldAlert, show: access.admin,
      guide: 'Pause changes or request that work resume.', status: me.workspace.mutation_frozen ? 'Changes paused' : null },
  ]

  return (
    <section aria-label="Workspace tools" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="type-h2 text-[#111315]">{guideOpen ? 'Start here' : 'Workspace tools'}</h2>
        <button type="button" aria-controls="first-use-guide" aria-expanded={guideOpen} onClick={toggleGuide}
          className="type-caption inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 font-medium hover:bg-slate-50">
          <CircleHelp className="h-4 w-4 text-teal-700" aria-hidden="true" />
          {guideOpen ? 'Hide guide' : 'Show guide'}
        </button>
      </div>
      {guideOpen && (
        <Card id="first-use-guide" className="border-teal-200 bg-teal-50/60">
          <CardHeader title="What FinRuntime does" />
          <div className="grid grid-cols-12 gap-4 px-5 pb-5 text-sm text-slate-700">
            <div className="col-span-12 md:col-span-6">
              <strong className="block text-[#111315]">When you make a draft</strong>
              Prepare a forecast or draft record, review it, then confirm it in the same session.
            </div>
            <div className="col-span-12 md:col-span-6">
              <strong className="block text-[#111315]">When Claude proposes a change</strong>
              An eligible reviewer receives a proposal in Reviews and inspects the changes before approving.
            </div>
          </div>
        </Card>
      )}
      <div className="grid grid-cols-12 gap-3">
        {tools.filter((tool) => tool.show).map(({ label, path, icon: Icon, guide, status }) => (
          <Link key={path} to={`/app/${workspaceId}/${path}`}
            className="col-span-12 rounded-xl border border-slate-200 bg-white p-4 hover:border-teal-300 hover:bg-teal-50/30 sm:col-span-6 xl:col-span-4">
            <div className="flex items-center gap-2.5">
              <Icon className="h-4 w-4 shrink-0 text-teal-700" aria-hidden="true" />
              <span className="type-body flex-1 font-semibold">{label}</span>
              <ArrowRight className="h-4 w-4 text-slate-500" aria-hidden="true" />
            </div>
            {guideOpen && <p className="type-caption mt-2 text-slate-600">{guide}</p>}
            {status && <span className="type-caption mt-2 inline-block rounded-full bg-slate-100 px-2 py-0.5 text-slate-700">{status}</span>}
          </Link>
        ))}
      </div>
    </section>
  )
}
