import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { apiClient, IS_DEV_FIXTURES_ENABLED } from './client'
import { devFixtureStore } from './devFixtures'
import type { WorkspaceEvent } from './types'
import { workspaceNotice } from '@/components/workspaceNotices'

export type RealtimeHealth = 'connected' | 'polling' | 'reconnecting'

const POLL_INTERVAL_MS = 8000
const affectedQueries: Record<string, string[]> = {
  module: ['module', 'modules', 'policies'],
  record: ['record', 'records'],
  policy: ['policies', 'module', 'modules'],
  forecast: ['forecast', 'forecasts'],
  connection: ['connections'],
  workspace: ['me'],
  budget: ['budget-variance'],
  actuals: ['actuals', 'budget-variance'],
}

export function useWorkspaceEvents(workspaceId: string | undefined, userId: string | undefined) {
  const queryClient = useQueryClient()
  const [health, setHealth] = useState<RealtimeHealth>('reconnecting')
  const [notices, setNotices] = useState<WorkspaceEvent[]>([])
  const latest = useRef(0)
  const storageKey = workspaceId && userId && !IS_DEV_FIXTURES_ENABLED
    ? `finruntime:seen-updates:${userId}:${workspaceId}` : null

  useEffect(() => {
    if (!workspaceId) return
    let sequence = 0
    try {
      sequence = Number(storageKey ? window.localStorage.getItem(storageKey) : 0) || 0
    } catch {
      // The feed also works when browser storage is unavailable.
    }
    latest.current = sequence
    let disposed = false
    let polling = false
    let timer: number | undefined
    setNotices([])

    function handleEvents(events: WorkspaceEvent[]) {
      const queries = new Set(['overview', 'proposal', 'proposals', 'pending-proposals', 'audit'])
      let received = false
      const relevant: WorkspaceEvent[] = []
      for (const event of events) {
        if (event.sequence <= sequence || event.workspace_id !== workspaceId) continue
        sequence = event.sequence
        latest.current = sequence
        received = true
        const recent = Date.now() - Date.parse(event.created_at) <= 24 * 60 * 60 * 1000
        if ((IS_DEV_FIXTURES_ENABLED || recent) && workspaceNotice(event)) relevant.push(event)
        for (const query of affectedQueries[event.type.split('.')[0]] ?? []) queries.add(query)
      }
      if (!received) return
      if (relevant.length) setNotices((current) => [...relevant.reverse(), ...current].slice(0, 20))
      for (const query of queries) {
        void queryClient.invalidateQueries({ queryKey: [query, workspaceId] })
      }
    }

    if (IS_DEV_FIXTURES_ENABLED) {
      setHealth('connected')
      return devFixtureStore.subscribe((event) => handleEvents([event]))
    }

    async function poll() {
      if (disposed || polling || !workspaceId) return
      window.clearTimeout(timer)
      polling = true
      let delay = POLL_INTERVAL_MS
      try {
        const page = await apiClient.getEvents(workspaceId, sequence)
        if (disposed) return
        handleEvents(page.items)
        setHealth('polling')
        if (page.next_cursor !== null) delay = 0
      } catch {
        if (!disposed) setHealth('reconnecting')
      } finally {
        polling = false
        if (!disposed) timer = window.setTimeout(poll, delay)
      }
    }

    void poll()
    window.addEventListener('focus', poll)
    return () => {
      disposed = true
      window.clearTimeout(timer)
      window.removeEventListener('focus', poll)
    }
  }, [workspaceId, userId, storageKey, queryClient])

  return {
    health,
    notices,
    dismissNotices: () => {
      try {
        if (storageKey) window.localStorage.setItem(storageKey, String(latest.current))
      } catch {
        // Dismiss for this visit.
      }
      setNotices([])
    },
  }
}
