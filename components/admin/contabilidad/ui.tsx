import type { ReactNode } from 'react'

const M2 = new Intl.NumberFormat('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** Valor contable con dos decimales (los libros no redondean a pesos). */
export const money = (n: number | null | undefined) => M2.format(Math.round(Number(n ?? 0) * 100) / 100 || 0)

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: string; tone?: 'bad' | 'good' }) {
  return (
    <div className="surface-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className={`text-lg font-semibold ${tone === 'bad' ? 'text-destructive' : tone === 'good' ? 'text-turquoise' : ''}`}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

export function Note({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'warn' }) {
  return <p className={`surface-card p-4 text-sm ${tone === 'warn' ? 'border-l-4 border-orange' : 'text-muted-foreground'}`}>{children}</p>
}

const fieldClass = 'h-10 rounded-lg border border-input bg-background px-3 text-sm'

/** Filtro GET que conserva la pestaña actual. */
export function FilterForm({ vista, fields, submit = 'Consultar' }: { vista: string; fields: { name: string; label: string; type?: string; value?: string; options?: { value: string; label: string }[]; placeholder?: string }[]; submit?: string }) {
  return (
    <form method="get" action="/admin/contabilidad" className="surface-card flex flex-wrap items-end gap-3 p-4">
      <input type="hidden" name="vista" value={vista} />
      {fields.map((f) => (
        <label key={f.name} className="flex flex-col gap-1 text-xs font-medium">
          {f.label}
          {f.options ? (
            <select name={f.name} defaultValue={f.value ?? ''} className={fieldClass}>
              {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ) : (
            <input name={f.name} type={f.type ?? 'text'} defaultValue={f.value} placeholder={f.placeholder} className={fieldClass} />
          )}
        </label>
      ))}
      <button type="submit" className="h-10 rounded-lg bg-navy px-4 text-sm font-medium text-white hover:bg-navy-800 dark:bg-electric">{submit}</button>
    </form>
  )
}

export const ENTRY_TONE: Record<string, 'navy' | 'electric' | 'turquoise' | 'orange' | 'red' | 'muted'> = {
  FV: 'turquoise', NC: 'red', ND: 'orange', RC: 'electric', FC: 'navy', CE: 'orange', CC: 'muted', SI: 'muted', CI: 'navy',
}
