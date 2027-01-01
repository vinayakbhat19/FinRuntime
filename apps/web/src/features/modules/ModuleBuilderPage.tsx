import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { apiClient } from '@/api/client'
import type { FieldType, ModuleConfig, ModuleField, Proposal } from '@/api/types'
import { DEFAULT_WORKSPACE_ID, useAuth } from '@/auth/AuthContext'
import {
  Button,
  Card,
  CardHeader,
  InlineAlert,
  PageHeader,
  StatusBadge,
} from '@/design-system/primitives'
import { createIdempotencyKey } from '@/lib/format'

const FIELD_TYPES: FieldType[] = [
  'text',
  'long_text',
  'integer',
  'decimal',
  'money',
  'boolean',
  'date',
  'select',
]

const EMPTY_CONFIG: ModuleConfig = {
  format_version: 1,
  module_key: 'expense_claims',
  label: 'Expense Claims',
  description: 'Employee reimbursement requests with policy review.',
  fields: [
    { key: 'title', label: 'Claim Title', type: 'text', required: true },
    { key: 'amount', label: 'Amount (INR)', type: 'money', currency: 'INR', required: true, min: '0.00' },
  ],
  rules: [
    {
      key: 'claim_review',
      when: { field: 'amount', op: 'gt', value: '5000.00' },
      action: { type: 'require_review', role: 'reviewer', message: 'Claims > INR 5,000 require review.' },
    },
  ],
  workflow: {
    initial: 'draft',
    states: ['draft', 'submitted', 'pending_review', 'approved', 'rejected'],
  },
}

export function ModuleBuilderPage({ moduleKey, onProposed }: {
  moduleKey?: string
  onProposed?: (proposal: Proposal) => void
} = {}) {
  const { ws, module: routeModule } = useParams<{ ws: string; module: string }>()
  const moduleParam = moduleKey ?? routeModule
  const workspaceId = ws ?? DEFAULT_WORKSPACE_ID
  const isNew = !moduleParam || moduleParam === 'new'
  const navigate = useNavigate()
  const { me } = useAuth()

  const { data: existing } = useQuery({
    queryKey: ['module', workspaceId, moduleParam],
    queryFn: () => apiClient.getModule(workspaceId, moduleParam ?? ''),
    enabled: !isNew,
  })

  const [config, setConfig] = useState<ModuleConfig>(EMPTY_CONFIG)
  const [reason, setReason] = useState('Propose typed module configuration')
  const [validationErrors, setValidationErrors] = useState<Array<{ path: string; message: string }>>([])
  const [validatedOk, setValidatedOk] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  useEffect(() => {
    if (existing?.config) {
      setConfig(existing.config)
    }
  }, [existing])

  const validateMutation = useMutation({
    mutationFn: () => apiClient.validateModuleModel(workspaceId, config),
    onSuccess: (res) => {
      setValidationErrors(res.errors)
      setValidatedOk(res.valid)
    },
  })

  const proposeMutation = useMutation({
    mutationFn: () =>
      apiClient.createProposal(workspaceId, {
        kind: isNew ? 'module.create' : 'module.update',
        target_id: existing?.id ?? null,
        expected_target_version: existing?.version ?? null,
        payload: config as unknown as Record<string, unknown>,
        reason: reason.trim() || 'Propose module schema',
        idempotency_key: createIdempotencyKey('mod'),
      }),
    onSuccess: (proposal) => {
      if (onProposed) onProposed(proposal)
      else navigate(`/app/${workspaceId}/approvals/${proposal.id}`)
    },
    onError: (err) => {
      setSubmitError(err instanceof Error ? err.message : 'Failed to submit module proposal.')
    },
  })

  const updateField = (idx: number, patch: Partial<ModuleField>) => {
    setValidatedOk(false)
    setConfig((prev) => ({
      ...prev,
      fields: prev.fields.map((f, i) => (i === idx ? { ...f, ...patch } : f)),
    }))
  }

  const addField = () => {
    setValidatedOk(false)
    setConfig((prev) => ({
      ...prev,
      fields: [
        ...prev.fields,
        { key: `field_${prev.fields.length + 1}`, label: 'New Field', type: 'text', required: false },
      ],
    }))
  }

  const removeField = (idx: number) => {
    setValidatedOk(false)
    setConfig((prev) => ({
      ...prev,
      fields: prev.fields.filter((_, i) => i !== idx),
    }))
  }

  const canPropose = Boolean(me?.scopes.includes('module:propose')) && !me?.workspace.mutation_frozen

  return (
    <div className="space-y-6">
      <PageHeader
        title={isNew ? 'New Module Builder' : `Edit Module: ${config.label}`}
        badge={<StatusBadge tone="warning">Draft (Not Live)</StatusBadge>}
      />

      {submitError && (
        <InlineAlert tone="danger" title="Proposal Failed">
          {submitError}
        </InlineAlert>
      )}

      {validationErrors.length > 0 && (
        <InlineAlert tone="danger" title="Schema Validation Errors">
          <ul className="list-disc pl-4">
            {validationErrors.map((e, i) => (
              <li key={i}>
                <span className="font-mono">{e.path}</span>: {e.message}
              </li>
            ))}
          </ul>
        </InlineAlert>
      )}

      {validatedOk && (
        <InlineAlert tone="positive" title="Server Schema Validation Passed">
          Configuration conforms to FinRuntime P0 vocabulary. Ready to submit as a pending
          proposal.
        </InlineAlert>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-8">
          <Card className="space-y-4 p-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Module Key (snake_case)</span>
                <input
                  type="text"
                  disabled={!isNew}
                  value={config.module_key}
                  onChange={(e) => {
                    setValidatedOk(false)
                    setConfig({ ...config, module_key: e.target.value })
                  }}
                  className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-1.5 font-mono text-sm text-[#0B1120] disabled:bg-slate-100 disabled:opacity-60"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-slate-700">Display Label</span>
                <input
                  type="text"
                  value={config.label}
                  onChange={(e) => {
                    setValidatedOk(false)
                    setConfig({ ...config, label: e.target.value })
                  }}
                  className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-1.5 text-sm text-[#0B1120]"
                />
              </label>
            </div>
          </Card>

          <Card>
            <CardHeader
              title="Typed Fields"
              action={
                <Button variant="secondary" size="sm" onClick={addField}>
                  <Plus className="h-3.5 w-3.5" /> Add Field
                </Button>
              }
            />
            <div className="divide-y divide-slate-200">
              {config.fields.map((field, idx) => (
                <div key={idx} className="grid items-end gap-3 p-4 sm:grid-cols-12">
                  <label className="space-y-1 sm:col-span-3">
                    <span className="text-[11px] font-semibold text-slate-600">Key</span>
                    <input
                      type="text"
                      value={field.key}
                      onChange={(e) => updateField(idx, { key: e.target.value })}
                      className="w-full rounded-xl border border-slate-400 bg-white px-2.5 py-1.5 font-mono text-xs text-[#0B1120]"
                    />
                  </label>
                  <label className="space-y-1 sm:col-span-3">
                    <span className="text-[11px] font-semibold text-slate-600">Label</span>
                    <input
                      type="text"
                      value={field.label ?? ''}
                      onChange={(e) => updateField(idx, { label: e.target.value })}
                      className="w-full rounded-xl border border-slate-400 bg-white px-2.5 py-1.5 text-xs text-[#0B1120]"
                    />
                  </label>
                  <label className="space-y-1 sm:col-span-3">
                    <span className="text-[11px] font-semibold text-slate-600">Type</span>
                    <select
                      value={field.type}
                      onChange={(e) => updateField(idx, { type: e.target.value as FieldType })}
                      className="w-full rounded-xl border border-slate-400 bg-white px-2.5 py-1.5 text-xs text-[#0B1120]"
                    >
                      {FIELD_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex items-center gap-2 pb-2 sm:col-span-2">
                    <input
                      type="checkbox"
                      checked={Boolean(field.required)}
                      onChange={(e) => updateField(idx, { required: e.target.checked })}
                      className="rounded border-slate-500"
                    />
                    <span className="text-xs font-medium text-slate-700">Required</span>
                  </label>
                  <div className="flex justify-end pb-1 sm:col-span-1">
                    <button
                      type="button"
                      aria-label={`Remove field ${field.key}`}
                      onClick={() => removeField(idx)}
                      className="cursor-pointer rounded-lg p-1.5 text-slate-500 hover:bg-red-100 hover:text-red-800"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card className="space-y-4 p-5">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700">Proposal Reason</span>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full rounded-xl border-[1.5px] border-[#0B1120] bg-white px-3 py-1.5 text-sm text-[#0B1120]"
              />
            </label>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => validateMutation.mutate()}
                disabled={validateMutation.isPending}
              >
                {validateMutation.isPending ? 'Validating...' : 'Validate Model'}
              </Button>
              <Button
                variant="primary"
                disabled={!canPropose || !validatedOk || proposeMutation.isPending}
                onClick={() => proposeMutation.mutate()}
              >
                {proposeMutation.isPending ? 'Submitting Proposal...' : 'Propose Module Revision'}
              </Button>
            </div>
          </Card>
        </div>

        <Card className="lg:col-span-4">
          <CardHeader title="Form preview" />
          <div className="space-y-3 p-5">
            {config.fields.map((f, i) => (
              <div key={i} className="space-y-1">
                <div className="text-xs font-semibold text-slate-700">
                  {f.label || f.key}
                  {f.required && <span className="ml-1 text-red-600">*</span>}
                </div>
                <div className="rounded-xl border border-slate-300 bg-[#FAF7F2] px-3 py-2 font-mono text-xs text-slate-500">
                  [{f.type}] {f.currency ? `(${f.currency})` : ''}
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  )
}
