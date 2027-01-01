import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { apiClient, IS_DEV_FIXTURES_ENABLED } from '@/api/client'
import { DEFAULT_WORKSPACE_ID, useAuth } from '@/auth/AuthContext'
import { Button, Card, InlineAlert, PageHeader } from '@/design-system/primitives'

export function OnboardingPage() {
  const navigate = useNavigate()
  const [workspaceName, setWorkspaceName] = useState(IS_DEV_FIXTURES_ENABLED ? 'KestrelPay FinOps' : '')
  const [mode, setMode] = useState<'synthetic' | 'empty'>('empty')
  const queryClient = useQueryClient()
  const { isAuthenticated, isLoading, workspaces, error } = useAuth()
  const bootstrap = useMutation({
    mutationFn: () => apiClient.createWorkspace({
      name: workspaceName.trim(), timezone: 'Asia/Kolkata', dataset: mode,
    }),
    onSuccess: (workspace) => {
      void queryClient.invalidateQueries({ queryKey: ['workspace-directory'] })
      navigate(`/app/${workspace.id}`, { replace: true })
    },
  })

  if (isLoading) return <div aria-label="Loading workspaces" className="mx-auto h-64 max-w-2xl" />
  if (!isAuthenticated) {
    if (!error) return <Navigate to="/login" replace />
    return <main className="mx-auto max-w-2xl px-4 py-10">
      <InlineAlert tone="danger" title="Sign-in unavailable">{error.message}</InlineAlert>
    </main>
  }

  if (!IS_DEV_FIXTURES_ENABLED) {
    if (workspaces.length === 1) return <Navigate to={`/app/${workspaces[0].id}`} replace />
    if (workspaces.length > 1) {
      return <div className="mx-auto max-w-2xl space-y-5 px-4 py-10">
        <PageHeader title="Choose a workspace" />
        <Card className="space-y-2 p-6">
          {workspaces.map((workspace) => (
            <Button key={workspace.id} className="w-full" variant="secondary"
              onClick={() => navigate(`/app/${workspace.id}`)}>{workspace.name}</Button>
          ))}
        </Card>
      </div>
    }
  }


  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-10">
      <PageHeader title="Create a workspace" />

      {(error || bootstrap.error) && (
        <InlineAlert tone="danger" title="Workspace setup unavailable">
          {(error ?? bootstrap.error)?.message}
        </InlineAlert>
      )}
      <Card className="space-y-5 p-6">
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-slate-700">Workspace Name</span>
          <input
            type="text"
            maxLength={100}
            value={workspaceName}
            onChange={(e) => setWorkspaceName(e.target.value)}
            className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-2 text-sm text-[#0B1120]"
          />
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-slate-300 bg-[#FAF7F2] p-3">
            <div className="text-[11px] font-semibold text-slate-500 uppercase">Base Currency</div>
            <div className="mt-1 font-mono text-sm font-bold text-[#0B1120]">INR (₹)</div>
          </div>
          <div className="rounded-xl border border-slate-300 bg-[#FAF7F2] p-3">
            <div className="text-[11px] font-semibold text-slate-500 uppercase">Timezone</div>
            <div className="mt-1 font-mono text-sm font-bold text-[#0B1120]">Asia/Kolkata</div>
          </div>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-xs font-semibold text-slate-700">Initial Dataset</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              aria-pressed={mode === 'synthetic'}
              onClick={() => setMode('synthetic')}
              className={`cursor-pointer rounded-xl border-[1.5px] p-3 text-left text-xs ${
                mode === 'synthetic'
                  ? 'border-[#0B1120] bg-[#F1F65E]/50 text-[#0B1120]'
                  : 'border-slate-300 bg-white text-slate-700'
              }`}
            >
              <div className="font-bold">Sample data</div>
            </button>
            <button
              type="button"
              aria-pressed={mode === 'empty'}
              onClick={() => setMode('empty')}
              className={`cursor-pointer rounded-xl border-[1.5px] p-3 text-left text-xs ${
                mode === 'empty'
                  ? 'border-[#0B1120] bg-[#F1F65E]/50 text-[#0B1120]'
                  : 'border-slate-300 bg-white text-slate-700'
              }`}
            >
              <div className="font-bold">Empty workspace</div>
            </button>
          </div>
        </fieldset>

        <div className="flex justify-end gap-2">
          <Button
            variant="primary"
            disabled={!workspaceName.trim() || bootstrap.isPending || Boolean(error)}
            onClick={() => {
              if (IS_DEV_FIXTURES_ENABLED) navigate(`/app/${DEFAULT_WORKSPACE_ID}`)
              else bootstrap.mutate()
            }}
          >
            {bootstrap.isPending ? 'Creating workspace…' : IS_DEV_FIXTURES_ENABLED ? 'Open workspace' : 'Create workspace'}
          </Button>
        </div>
      </Card>
    </div>
  )
}
