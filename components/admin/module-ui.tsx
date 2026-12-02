import type { ReactNode } from 'react'
import { CheckCircle2, Lock } from 'lucide-react'
import { navIcon } from '@/components/admin/nav-icons'

export type PillTone = 'navy' | 'electric' | 'turquoise' | 'orange' | 'red' | 'muted'
const PILL: Record<PillTone, string> = {
  navy: 'bg-navy/10 text-navy dark:bg-blue-400/10 dark:text-blue-300',
  electric: 'bg-electric/10 text-electric dark:text-blue-300',
  turquoise: 'bg-turquoise/10 text-turquoise dark:text-teal-300',
  orange: 'bg-orange/10 text-orange-dark dark:text-orange-light',
  red: 'bg-destructive/10 text-destructive',
  muted: 'bg-muted text-muted-foreground',
}

export function Pill({ tone = 'muted', children }: { tone?: PillTone; children: ReactNode }) {
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${PILL[tone]}`}>{children}</span>
}

export function ModuleHeader({
  icon,
  title,
  description,
  actions,
}: {
  icon: string
  title: string
  description: string
  actions?: ReactNode
}) {
  const Icon = navIcon(icon)
  return (
    <section className="surface-card flex flex-col gap-4 p-6 lg:flex-row lg:items-center">
      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-navy text-white shadow-sm dark:bg-electric">
        <Icon className="h-6 w-6" />
      </span>
      <div className="min-w-0 flex-1">
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </section>
  )
}

/** Muestra qué acciones del módulo puede ejecutar el rol actual. */
export function RoleActions({ items }: { items: { label: string; allowed: boolean }[] }) {
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Acciones de su rol en este módulo">
      {items.map((i) => (
        <li
          key={i.label}
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ${i.allowed ? 'bg-turquoise/10 text-turquoise dark:text-teal-300' : 'bg-muted text-muted-foreground'}`}
        >
          {i.allowed ? <CheckCircle2 className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
          {i.label}
        </li>
      ))}
    </ul>
  )
}

export function DataTable({
  title,
  subtitle,
  columns,
  rows,
  empty = 'Sin registros.',
  minWidth = 760,
}: {
  title: string
  subtitle?: string
  columns: string[]
  rows: { key: string; cells: ReactNode[] }[]
  empty?: string
  minWidth?: number
}) {
  return (
    <section className="surface-card overflow-hidden">
      <div className="px-6 py-4">
        <h2 className="text-base font-semibold">{title}</h2>
        {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
      </div>
      {rows.length === 0 ? (
        <p className="px-6 pb-6 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" style={{ minWidth }}>
            <thead className="bg-muted/60 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                {columns.map((c, i) => (
                  <th key={c} className={`py-3 font-semibold ${i === 0 ? 'pl-6 pr-4' : 'px-4'}`}>
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-t border-border/60 align-top transition-colors hover:bg-muted/40">
                  {r.cells.map((c, i) => (
                    <td key={i} className={`py-3 ${i === 0 ? 'pl-6 pr-4' : 'px-4'}`}>
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export function LoadError({ what }: { what: string }) {
  return <p className="surface-card p-5 text-sm text-destructive">No fue posible cargar {what}. Intente recargar la página.</p>
}
