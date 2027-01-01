import { useState } from 'react'
import { ChevronDown, ChevronUp, GitBranch } from 'lucide-react'
import type { AuditEvent, Proposal } from '@/api/types'
import { useTheme } from '@/design-system/ThemeContext'
import { cn, formatDateTime, shortHash } from '@/lib/format'
import { proposalSourceLabel } from './InlineProposalReview'

function initialsFor(name: string): string {
  return (
    name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0])
      .join('')
      .toUpperCase() || 'AG'
  )
}

interface BranchThread {
  id: string
  title: string
  author: string
  source: string
  timestamp: string
  summary: string
  status: string
  children: Array<{
    id: string
    actor: string
    timestamp: string
    message: string
    diffLabel?: string
    subItems?: Array<{
      id: string
      actor: string
      timestamp: string
      message: string
    }>
  }>
}

function buildThreads(proposals: Proposal[], auditEvents: AuditEvent[]): BranchThread[] {
  const threads: BranchThread[] = proposals.map((p) => {
    const relatedAudits = auditEvents.filter((a) => a.proposal_id === p.id)
    const diffEntries = Object.entries(p.preview.after ?? {})
      .slice(0, 4)
      .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)

    const children: BranchThread['children'] = []

    if (p.preview.before || diffEntries.length > 0) {
      children.push({
        id: `${p.id}-diff`,
        actor: `${proposalSourceLabel(p)} • ${p.kind}`,
        timestamp: formatDateTime(p.created_at),
        message: p.reason || p.preview.summary,
        diffLabel: diffEntries.join(' • '),
        subItems: relatedAudits.map((ev) => ({
          id: ev.id,
          actor: ev.actor_name,
          timestamp: formatDateTime(ev.created_at),
          message: `${ev.action} (${ev.outcome}) • ${ev.entity_type}:${ev.entity_id} • ${shortHash(ev.correlation_id)}`,
        })),
      })
    }

    if (p.decided_by_name) {
      children.push({
        id: `${p.id}-decision`,
        actor: p.decided_by_name,
        timestamp: formatDateTime(p.decided_at),
        message: `${p.status.toUpperCase()}: ${p.decision_reason ?? 'Reviewed in workspace'}`,
      })
    }

    return {
      id: p.id,
      title: `${p.kind} • ${proposalSourceLabel(p)}`,
      author: p.author_name,
      source: proposalSourceLabel(p),
      timestamp: formatDateTime(p.created_at),
      summary: p.preview.summary,
      status: p.status,
      children,
    }
  })

  // Include standalone audit events not tied to a proposal (e.g. freeze, connection.revoked)
  const proposalIds = new Set(proposals.map((p) => p.id))
  auditEvents
    .filter((ev) => !ev.proposal_id || !proposalIds.has(ev.proposal_id))
    .slice(0, 6)
    .forEach((ev) => {
      threads.push({
        id: ev.id,
        title: `${ev.action} • ${ev.origin}`,
        author: ev.actor_name,
        source: ev.origin === 'mcp' ? 'Connected assistant' : 'Manual',
        timestamp: formatDateTime(ev.created_at),
        summary: `${ev.entity_type}:${ev.entity_id} (${ev.outcome})`,
        status: ev.outcome,
        children: [
          {
            id: `${ev.id}-detail`,
            actor: ev.actor_name,
            timestamp: formatDateTime(ev.created_at),
            message: `Correlation ${ev.correlation_id}`,
            diffLabel: JSON.stringify(ev.redacted_diff),
          },
        ],
      })
    })

  return threads
}

function BranchCard({
  thread,
  workspaceName,
  onOpen,
  isDark,
}: {
  thread: BranchThread
  workspaceName: string
  onOpen?: (id: string) => void
  isDark: boolean
}) {
  const [expanded, setExpanded] = useState(thread.status === 'pending')
  const [subExpanded, setSubExpanded] = useState<Record<string, boolean>>({})

  const surface = isDark
    ? 'border-slate-800 bg-[#13151B] text-slate-100'
    : 'border-slate-200 bg-white text-[#111315]'
  const mutedText = isDark ? 'text-slate-400' : 'text-slate-500'
  const lineBorder = isDark ? 'border-slate-700' : 'border-slate-200'
  const pillBg = isDark
    ? 'border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800'
    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'

  return (
    <div className={cn('rounded-2xl border p-4 shadow-sm transition-all', surface)}>
      {/* Top Header: # Workspace / Branch + Open button */}
      <div className={cn('flex items-center justify-between border-b pb-3', lineBorder)}>
        <div className="type-caption flex items-center gap-2 font-medium">
          <GitBranch className="h-3.5 w-3.5 text-teal-600" aria-hidden="true" />
          <span className={mutedText}>{workspaceName}</span>
          <span className={mutedText}>/</span>
          <span className="font-mono font-semibold">{thread.title}</span>
        </div>
        {onOpen && (
          <button
            type="button"
            onClick={() => onOpen(thread.id)}
            className={cn('btn-spring type-caption cursor-pointer rounded-lg border px-2.5 py-1 font-medium', pillBg)}
          >
            Open
          </button>
        )}
      </div>

      {/* Root Node */}
      <div className="mt-3.5 flex items-start gap-3">
        <span className="type-caption flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-600/20 font-semibold text-amber-500 ring-1 ring-amber-500/40">
          {initialsFor(thread.author)}
        </span>

        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="type-caption flex flex-wrap items-center gap-2">
              <span className="font-semibold">{thread.author}</span>
              <span className={mutedText}>{thread.timestamp}</span>
            </div>
            <span
              className={cn(
                'type-caption rounded-full px-2 py-0.5 font-mono font-medium',
                thread.status === 'pending'
                  ? 'bg-amber-500/15 text-amber-500'
                  : thread.status === 'executed' || thread.status === 'success'
                    ? 'bg-emerald-500/15 text-emerald-500'
                    : 'bg-slate-500/15 text-slate-400',
              )}
            >
              {thread.status}
            </span>
          </div>

          <p className="type-body leading-snug">{thread.summary}</p>

          {/* Expand / Collapse Branch Replies Pill */}
          {thread.children.length > 0 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className={cn(
                'btn-spring type-caption inline-flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1 font-medium',
                pillBg,
              )}
            >
              <span className="flex -space-x-1.5">
                <span className="h-3.5 w-3.5 rounded-full bg-teal-500 ring-1 ring-white" />
                <span className="h-3.5 w-3.5 rounded-full bg-sky-500 ring-1 ring-white" />
              </span>
              <span>
                {expanded
                  ? 'Hide changes'
                  : `${thread.children.length} ${thread.children.length === 1 ? 'change' : 'changes'}`}
              </span>
              {expanded ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          {/* Nested Branch Tree */}
          {expanded && (
            <div className="mt-2 space-y-3 pt-1">
              {thread.children.map((child) => {
                const subOpen = Boolean(subExpanded[child.id])
                return (
                  <div key={child.id} className="relative pl-5">
                    {/* Curved L-Connector */}
                    <div
                      aria-hidden="true"
                      className={cn(
                        'pointer-events-none absolute top-0 left-0 h-5 w-4 rounded-bl-xl border-b border-l',
                        lineBorder,
                      )}
                    />
                    <div className="flex items-start gap-2.5">
                      <span className="type-caption flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-sky-500/20 font-semibold text-sky-500">
                        {initialsFor(child.actor)}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="type-caption flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{child.actor}</span>
                          <span className={mutedText}>{child.timestamp}</span>
                        </div>
                        <p className="type-caption leading-relaxed">{child.message}</p>
                        {child.diffLabel && (
                          <div
                            className={cn(
                              'type-caption rounded-lg border px-2.5 py-1.5 font-mono',
                              isDark
                                ? 'border-slate-800 bg-black/30 text-teal-300'
                                : 'border-slate-200 bg-[#F7F8FA] text-slate-700',
                            )}
                          >
                            {child.diffLabel}
                          </div>
                        )}

                        {child.subItems && child.subItems.length > 0 && (
                          <div>
                            <button
                              type="button"
                              onClick={() =>
                                setSubExpanded((prev) => ({
                                  ...prev,
                                  [child.id]: !prev[child.id],
                                }))
                              }
                              className={cn(
                                'btn-spring type-caption mt-1 inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium',
                                pillBg,
                              )}
                            >
                              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                              <span>
                                {subOpen ? 'Hide' : `${child.subItems.length} audit`}
                              </span>
                              {subOpen ? (
                                <ChevronUp className="h-3 w-3" />
                              ) : (
                                <ChevronDown className="h-3 w-3" />
                              )}
                            </button>

                            {subOpen && (
                              <div className="mt-2 space-y-2">
                                {child.subItems.map((sub) => (
                                  <div key={sub.id} className="relative pl-5">
                                    <div
                                      aria-hidden="true"
                                      className={cn(
                                        'pointer-events-none absolute top-0 left-0 h-4 w-4 rounded-bl-xl border-b border-l',
                                        lineBorder,
                                      )}
                                    />
                                    <div className="type-caption">
                                      <span className="font-semibold">{sub.actor}</span>{' '}
                                      <span className={mutedText}>{sub.timestamp}</span>
                                      <div className="mt-0.5 font-mono text-emerald-600">
                                        {sub.message}
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function AgentBranchHistory({
  workspaceName,
  proposals,
  auditEvents,
  onOpenProposal,
}: {
  workspaceName: string
  proposals: Proposal[]
  auditEvents: AuditEvent[]
  onOpenProposal?: (proposalId: string) => void
}) {
  const { resolved } = useTheme()
  const isDark = resolved === 'dark'
  const threads = buildThreads(proposals, auditEvents)

  if (threads.length === 0) {
    return (
      <div className="type-caption rounded-2xl border border-slate-200 bg-white p-6 text-center text-slate-500">
        No agent, MCP, or manual change branches recorded yet.
      </div>
    )
  }

  return (
    <div className="space-y-3">
      {threads.slice(0, 8).map((thread) => (
        <BranchCard
          key={thread.id}
          thread={thread}
          workspaceName={workspaceName}
          onOpen={onOpenProposal}
          isDark={isDark}
        />
      ))}
    </div>
  )
}
