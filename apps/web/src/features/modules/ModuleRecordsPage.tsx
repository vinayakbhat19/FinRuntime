import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { apiClient } from '@/api/client'
import { DEFAULT_WORKSPACE_ID, useAuth } from '@/auth/AuthContext'
import {
  Button,
  Card,
  CardHeader,
  InlineAlert,
  PageHeader,
  StatusBadge,
} from '@/design-system/primitives'
import { createIdempotencyKey, formatDateTime } from '@/lib/format'

export function ModuleRecordsPage() {
  const { ws, key } = useParams<{ ws: string; key: string }>()
  const workspaceId = ws ?? DEFAULT_WORKSPACE_ID
  const moduleKey = key ?? 'vendor_requests'
  const navigate = useNavigate()
  const { me } = useAuth()

  const [showCreate, setShowCreate] = useState(false)
  const [formValues, setFormValues] = useState<Record<string, string>>({})
  const [reason, setReason] = useState('New manual record submission')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const { data: mod, isLoading: loadingMod } = useQuery({
    queryKey: ['module', workspaceId, moduleKey],
    queryFn: () => apiClient.getModule(workspaceId, moduleKey),
  })

  const { data: records = [], isLoading: loadingRecs } = useQuery({
    queryKey: ['records', workspaceId, moduleKey],
    queryFn: () => apiClient.getModuleRecords(workspaceId, moduleKey),
  })

  const createMutation = useMutation({
    mutationFn: () => {
      if (!mod) throw new Error('Load the approved module first.')
      const values = Object.fromEntries(mod.config.fields.flatMap<[string, string | number | boolean]>((field) => {
        const raw = formValues[field.key]
        if (!raw?.trim()) return []
        if (field.type === 'integer') {
          if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
            throw new Error(`${field.label ?? field.key} must be an integer.`)
          }
          return [[field.key, Number(raw)]]
        }
        if (field.type === 'boolean') return [[field.key, raw === 'true']]
        return [[field.key, raw]]
      }))
      return apiClient.createProposal(workspaceId, {
        kind: 'record.create',
        target_id: mod?.id ?? null,
        expected_target_version: mod?.version ?? null,
        payload: {
          module_id: mod.id,
          module_key: mod.key,
          schema_revision_id: mod.live_revision_id,
          values,
        },
        reason: reason.trim() || 'Create module record',
        idempotency_key: createIdempotencyKey('rec'),
      })
    },
    onSuccess: (proposal) => {
      navigate(`/app/${workspaceId}/approvals/${proposal.id}`)
    },
    onError: (err) => {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to propose record creation.')
    },
  })

  const canPropose = Boolean(me?.scopes.includes('record:propose')) && !me?.workspace.mutation_frozen

  if (loadingMod || loadingRecs) {
    return <div className="h-56 animate-pulse rounded-2xl bg-slate-200" />
  }

  if (!mod) {
    return <InlineAlert tone="danger" title="Module Not Found" />
  }

  const visibleFields = mod.config.fields.slice(0, 4)

  return (
    <div className="space-y-6">
      <PageHeader
        title={mod.label}
        description={mod.config.description ?? `Module key: ${mod.key}`}
        badge={<StatusBadge tone="teal">Schema Rev {mod.revision_no}</StatusBadge>}
        actions={
          canPropose && (
            <Button variant="primary" size="sm" onClick={() => setShowCreate((s) => !s)}>
              <Plus className="h-4 w-4" /> New draft
            </Button>
          )
        }
      />

      {errorMsg && (
        <InlineAlert tone="danger" title="Proposal Error">
          {errorMsg}
        </InlineAlert>
      )}

      {showCreate && (
        <Card>
          <CardHeader
            title={`New ${mod.label} draft`}
          />
          <form
            className="grid gap-4 p-5 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault()
              createMutation.mutate()
            }}
          >
            {mod.config.fields.map((field) => (
              <label
                key={field.key}
                className={`block space-y-1 ${field.type === 'long_text' ? 'sm:col-span-2' : ''}`}
              >
                <span className="text-xs font-semibold text-slate-700">
                  {field.label ?? field.key}
                  {field.required && <span className="ml-1 text-red-600">*</span>}
                </span>
                {field.type === 'select' || field.type === 'boolean' ? (
                  <select
                    required={field.required}
                    value={formValues[field.key] ?? ''}
                    onChange={(e) =>
                      setFormValues({ ...formValues, [field.key]: e.target.value })
                    }
                    className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-1.5 text-sm text-[#0B1120]"
                  >
                    <option value="">Select...</option>
                    {(field.type === 'boolean' ? ['true', 'false'] : field.options ?? []).map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : field.type === 'long_text' ? (
                  <textarea
                    required={field.required}
                    rows={2}
                    value={formValues[field.key] ?? ''}
                    onChange={(e) =>
                      setFormValues({ ...formValues, [field.key]: e.target.value })
                    }
                    className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-1.5 text-sm text-[#0B1120]"
                  />
                ) : (
                  <input
                    type={field.type === 'date' ? 'date' : field.type === 'integer' ? 'number' : 'text'}
                    required={field.required}
                    value={formValues[field.key] ?? ''}
                    onChange={(e) =>
                      setFormValues({ ...formValues, [field.key]: e.target.value })
                    }
                    className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-1.5 text-sm text-[#0B1120]"
                  />
                )}
              </label>
            ))}

            <label className="block space-y-1 sm:col-span-2">
              <span className="text-xs font-semibold text-slate-700">Proposal Reason</span>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-1.5 text-sm text-[#0B1120]"
              />
            </label>

            <div className="flex justify-end gap-2 sm:col-span-2">
              <Button type="button" variant="ghost" onClick={() => setShowCreate(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={createMutation.isPending}>
                {createMutation.isPending ? 'Submitting...' : 'Review draft'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Card>
        <CardHeader
          title="Persisted Records"
          subtitle={`${records.length} records validated against schema revision ${mod.revision_no}`}
        />
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-[#FAF7F2] text-slate-600 uppercase">
                <th className="px-4 py-3 font-semibold">ID</th>
                {visibleFields.map((f) => (
                  <th key={f.key} className="px-4 py-3 font-semibold">
                    {f.label ?? f.key}
                  </th>
                ))}
                <th className="px-4 py-3 font-semibold">State</th>
                <th className="px-4 py-3 font-semibold">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {records.map((rec) => (
                <tr key={rec.id} className="hover:bg-[#FAF7F2]">
                  <td className="px-4 py-3 font-mono">
                    <Link
                      to={`/app/${workspaceId}/m/${moduleKey}/${rec.id}`}
                      className="font-semibold text-teal-700 hover:underline"
                    >
                      {rec.id}
                    </Link>
                  </td>
                  {visibleFields.map((f) => (
                    <td key={f.key} className="px-4 py-3 text-[#0B1120]">
                      {String(rec.values[f.key] ?? '—')}
                    </td>
                  ))}
                  <td className="px-4 py-3">
                    <StatusBadge
                      tone={
                        rec.state === 'approved'
                          ? 'positive'
                          : rec.state === 'rejected'
                            ? 'danger'
                            : 'warning'
                      }
                    >
                      {rec.state}
                    </StatusBadge>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{formatDateTime(rec.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}
