import { Link } from 'react-router-dom'
import { useAuth } from '@/auth/AuthContext'
import { Card, CardHeader, PageHeader, StatusBadge } from '@/design-system/primitives'

export function SettingsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Workspace settings" />
      <WorkspaceDetails />
    </div>
  )
}

export function WorkspaceDetails() {
  const { me, workspaces } = useAuth()

  return (
    <Card>
      <CardHeader title="Workspace" />
      <dl className="divide-y divide-slate-200 px-5 text-xs">
        <div className="flex justify-between py-3">
          <dt className="text-slate-600">Name</dt>
          <dd className="font-mono font-semibold text-[#0B1120]">{me?.workspace.name}</dd>
        </div>
        <div className="flex justify-between py-3">
          <dt className="text-slate-600">Base Currency</dt>
          <dd className="font-mono font-semibold text-[#0B1120]">{me?.workspace.currency}</dd>
        </div>
        <div className="flex justify-between py-3">
          <dt className="text-slate-600">Timezone</dt>
          <dd className="font-mono font-semibold text-[#0B1120]">{me?.workspace.timezone}</dd>
        </div>
        <div className="flex justify-between py-3">
          <dt className="text-slate-600">Your Active Role</dt>
          <dd>
            <StatusBadge tone="teal">{me?.role_key}</StatusBadge>
          </dd>
        </div>
      </dl>
      {workspaces.length > 1 && <Link className="block px-5 pb-4 text-sm font-medium text-teal-700 hover:underline" to="/onboarding">Switch workspace</Link>}
    </Card>
  )
}
