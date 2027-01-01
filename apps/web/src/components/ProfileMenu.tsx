import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { LogOut, Monitor, Moon, Sun, UserCheck } from 'lucide-react'
import { IS_DEV_FIXTURES_ENABLED } from '@/api/client'
import { DEMO_PERSONAS } from '@/api/devFixtures'
import type { MeResponse, RoleKey } from '@/api/types'
import { useTheme, type ThemeMode } from '@/design-system/ThemeContext'
import { cn } from '@/lib/format'

export function ProfileMenu({
  me,
  onSwitchPersona,
  onLogout,
}: {
  me: MeResponse
  onSwitchPersona: (role: RoleKey) => void
  onLogout: () => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const { mode, resolved, setMode } = useTheme()

  const initials =
    me.user.display_name
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join('') || 'FR'

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const isDark = resolved === 'dark'

  const themeOptions: Array<{ id: ThemeMode; label: string; icon: typeof Sun }> = [
    { id: 'light', label: 'Light theme', icon: Sun },
    { id: 'dark', label: 'Dark theme', icon: Moon },
    { id: 'system', label: 'System theme', icon: Monitor },
  ]

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Open profile menu"
        onClick={() => setOpen((v) => !v)}
        className="btn-spring type-caption flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-[#111315] font-semibold text-white shadow-sm ring-2 ring-white hover:bg-slate-800"
      >
        {initials}
      </button>

      {open && (
        <div
          role="menu"
          className={cn(
            'animate-popover-in absolute right-0 top-11 z-50 w-72 origin-top-right rounded-2xl border p-2 shadow-xl',
            isDark
              ? 'border-slate-800 bg-[#141821] text-slate-100'
              : 'border-slate-200/90 bg-white text-[#111315]',
          )}
        >
          {/* Header */}
          <div className="flex items-center gap-3 px-2.5 py-2.5">
            <span className="type-caption flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#111315] font-semibold text-white ring-1 ring-slate-300">
              {initials}
            </span>
            <div className="min-w-0">
              <div className="type-body truncate font-semibold">{me.user.display_name}</div>
              <div className="type-caption truncate text-slate-500">{me.user.email}</div>
            </div>
          </div>

          <div className={cn('my-1.5 border-t', isDark ? 'border-slate-800' : 'border-slate-100')} />

          {/* Menu Items */}
          <div className="space-y-0.5">
            {IS_DEV_FIXTURES_ENABLED && (
              <div
                className={cn(
                  'type-caption flex items-center justify-between gap-2 rounded-xl px-3 py-2 font-medium',
                  isDark ? 'hover:bg-white/10' : 'hover:bg-slate-100',
                )}
              >
                <span className="flex items-center gap-2.5">
                  <UserCheck className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  <span>Role</span>
                </span>
                <select
                  aria-label="Switch demo persona in menu"
                  value={me.role_key}
                  onChange={(e) => {
                    onSwitchPersona(e.target.value as RoleKey)
                    setOpen(false)
                  }}
                  className={cn(
                    'type-caption cursor-pointer rounded-lg border px-2 py-0.5 font-medium',
                    isDark
                      ? 'border-slate-700 bg-slate-900 text-slate-100'
                      : 'border-slate-200 bg-white text-[#111315]',
                  )}
                >
                  {DEMO_PERSONAS.map((p) => (
                    <option key={p.role_key} value={p.role_key}>
                      {p.role_key}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Theme 3-option animated pill toggle */}
            <div className="type-caption flex items-center justify-between rounded-xl px-3 py-2 font-medium">
              <span className="flex items-center gap-2.5">
                <Moon className="h-4 w-4 text-slate-500" aria-hidden="true" />
                <span>Theme</span>
              </span>
              <div
                className={cn(
                  'inline-flex items-center gap-0.5 rounded-full border p-0.5',
                  isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-slate-100',
                )}
              >
                {themeOptions.map((opt) => {
                  const Icon = opt.icon
                  const active = mode === opt.id
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-label={opt.label}
                      onClick={() => setMode(opt.id)}
                      className={cn(
                        'btn-spring flex h-6 w-6 cursor-pointer items-center justify-center rounded-full',
                        active
                          ? isDark
                            ? 'bg-white text-[#111315] shadow-xs'
                            : 'bg-white text-[#111315] shadow-xs'
                          : 'text-slate-400 hover:text-slate-600',
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          <div className={cn('my-1.5 border-t', isDark ? 'border-slate-800' : 'border-slate-100')} />

          <button
            type="button"
            onClick={() => {
              setOpen(false)
              void onLogout().then(() => navigate('/login'))
            }}
            className={cn(
              'btn-spring type-caption flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 font-medium',
              isDark ? 'text-slate-300 hover:bg-white/10' : 'text-slate-700 hover:bg-slate-100',
            )}
          >
            <LogOut className="h-4 w-4 text-slate-500" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      )}
    </div>
  )
}
