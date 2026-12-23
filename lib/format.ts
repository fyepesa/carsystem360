// Formatos deterministas (locale + zona horaria explícitos) para evitar diferencias servidor/cliente.
const TZ = 'America/Bogota'

const COP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 })
const INT = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 })
const DATE = new Intl.DateTimeFormat('es-CO', { day: '2-digit', month: 'short', year: 'numeric', timeZone: TZ })
const DATETIME = new Intl.DateTimeFormat('es-CO', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: TZ,
})

function toDate(value?: string | Date | null): Date | null {
  if (!value) return null
  const d = typeof value === 'string' ? new Date(value) : value
  return Number.isNaN(d?.getTime?.()) ? null : d
}

export function formatCOP(value?: number | string | null): string {
  const n = Number(value ?? 0)
  return COP.format(Number.isFinite(n) ? n : 0)
}

export function formatInt(value?: number | string | null): string {
  const n = Number(value ?? 0)
  return INT.format(Number.isFinite(n) ? n : 0)
}

export function formatDate(value?: string | Date | null, empty = 'No registrada'): string {
  const d = toDate(value)
  return d ? DATE.format(d) : empty
}

export function formatDateTime(value?: string | Date | null, empty = '—'): string {
  const d = toDate(value)
  return d ? DATETIME.format(d) : empty
}

const TIME = new Intl.DateTimeFormat('es-CO', { hour: '2-digit', minute: '2-digit', timeZone: TZ })
export function formatTime(value?: string | Date | null, empty = ''): string {
  const d = toDate(value)
  return d ? TIME.format(d) : empty
}

export function initials(name?: string | null): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean)
  const first = parts?.[0]?.[0] ?? '?'
  return first.toUpperCase()
}
