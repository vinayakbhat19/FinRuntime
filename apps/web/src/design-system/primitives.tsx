import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/format'

export function Card({
  className,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-2xl border border-slate-200/90 bg-white text-[#111315] shadow-[0_1px_3px_rgba(17,19,21,0.03)]',
        className,
      )}
      {...props}
    >
      {children}
    </div>
  )
}

export function CardHeader({
  title,
  subtitle,
  action,
  className,
}: {
  title: string
  subtitle?: string
  action?: ReactNode
  className?: string
}) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4',
        className,
      )}
    >
      <div>
        <h2 className="type-body font-semibold text-[#111315]">{title}</h2>
        {subtitle && <p className="type-caption mt-0.5 text-slate-500">{subtitle}</p>}
      </div>
      {action && <div className="flex items-center gap-2">{action}</div>}
    </div>
  )
}

type BadgeTone = 'neutral' | 'teal' | 'positive' | 'warning' | 'danger' | 'info'

const TONE_CLASSES: Record<BadgeTone, string> = {
  neutral: 'border-slate-200 bg-slate-100 text-slate-700',
  teal: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  positive: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  warning: 'border-amber-200 bg-amber-50 text-amber-800',
  danger: 'border-red-200 bg-red-50 text-red-700',
  info: 'border-slate-200 bg-slate-50 text-slate-700',
}

export function StatusBadge({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: BadgeTone
  children: ReactNode
  className?: string
}) {
  return (
    <span
      className={cn(
        'type-caption inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-medium',
        TONE_CLASSES[tone],
        className,
      )}
    >
      {children}
    </span>
  )
}

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost'

// Afternoon CTA pattern: solid #111315 charcoal pill primary, crisp white bordered secondary
const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-[#111315] text-white hover:bg-slate-800 border border-[#111315] shadow-xs font-medium',
  secondary:
    'bg-white text-[#111315] hover:bg-slate-50 border border-slate-200 shadow-xs font-medium',
  danger:
    'bg-red-50 text-red-700 hover:bg-red-100 border border-red-200 font-medium',
  ghost:
    'bg-transparent text-slate-600 hover:bg-slate-100 hover:text-[#111315] border border-transparent font-medium',
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: 'sm' | 'md'
}) {
  return (
    <button
      className={cn(
        'btn-spring type-caption inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'px-3.5 py-1.5' : 'px-4 py-2.5',
        BUTTON_VARIANTS[variant],
        className,
      )}
      {...props}
    >
      {children}
    </button>
  )
}

export function MetricTile({
  label,
  value,
  meta,
  tone = 'neutral',
}: {
  label: string
  value: string
  meta?: string
  tone?: 'neutral' | 'positive' | 'warning' | 'danger' | 'teal'
}) {
  const valueTone =
    tone === 'positive' || tone === 'teal'
      ? 'text-emerald-700'
      : tone === 'warning'
        ? 'text-amber-700'
        : tone === 'danger'
          ? 'text-red-700'
          : 'text-[#111315]'

  return (
    <Card className="px-5 py-4">
      <div className="type-caption font-medium text-slate-500">{label}</div>
      <div className={cn('type-h2 mt-1 font-mono tabular-nums', valueTone)}>{value}</div>
      {meta && <div className="type-caption mt-1 text-slate-500">{meta}</div>}
    </Card>
  )
}

export function InlineAlert({
  tone = 'info',
  title,
  children,
  className,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'positive'
  title: string
  children?: ReactNode
  className?: string
}) {
  const borderBg =
    tone === 'danger'
      ? 'border-red-200 bg-red-50 text-red-900'
      : tone === 'warning'
        ? 'border-amber-200 bg-amber-50 text-amber-900'
        : tone === 'positive'
          ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
          : 'border-slate-200 bg-white text-slate-800'

  return (
    <div role="status" className={cn('type-body rounded-2xl border px-4 py-3', borderBg, className)}>
      <div className="font-semibold">{title}</div>
      {children && <div className="type-caption mt-1 opacity-90">{children}</div>}
    </div>
  )
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action?: ReactNode
}) {
  return (
    <Card className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <h3 className="type-body font-semibold text-[#111315]">{title}</h3>
      {description && <p className="type-caption mt-1 max-w-md text-slate-500">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </Card>
  )
}

export function PageHeader({
  title,
  description,
  badge,
  actions,
}: {
  title: string
  description?: string
  badge?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 pb-1">
      <div>
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="type-h2 text-[#111315]">{title}</h1>
          {badge}
        </div>
        {description && <p className="type-caption mt-0.5 text-slate-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}
