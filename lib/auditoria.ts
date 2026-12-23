// Filtros de la bitácora de auditoría. Los comparten la pantalla y la descarga en CSV.
import type { Prisma } from '@prisma/client'

export const AUDIT_PAGE = 100
export const AUDIT_EXPORT_MAX = 5000
/** Contadores internos de los límites de intentos: no son acciones de personas. Solo se ven si se eligen en «Entidad». */
export const TECHNICAL_ENTITIES = ['Limite', 'LoginIP']

export interface AuditFilters { usuario: string; accion: string; entidad: string; desde: string; hasta: string }
export type AuditQuery = Partial<Record<keyof AuditFilters | 'pagina', string | string[]>>

const one = (v?: string | string[] | null) => (Array.isArray(v) ? v[0] : v)?.trim() ?? ''
function day(v: string): string {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(v)) return ''
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v) ? v : ''
}

export function auditFilters(q: AuditQuery): AuditFilters {
  const code = (v: string, re: RegExp) => (re.test(v) ? v : '')
  return {
    usuario: one(q.usuario).slice(0, 80),
    accion: code(one(q.accion), /^[A-Z0-9_]{2,60}$/),
    entidad: code(one(q.entidad), /^[A-Za-z0-9_]{2,40}$/),
    desde: day(one(q.desde)),
    hasta: day(one(q.hasta)),
  }
}

/** Días completos en hora de Colombia (UTC−5, sin horario de verano). */
export function auditWhere(f: AuditFilters): Prisma.AuditLogWhereInput {
  const where: Prisma.AuditLogWhereInput = { entity: f.entidad || { notIn: TECHNICAL_ENTITIES } }
  if (f.accion) where.action = f.accion
  if (f.usuario) {
    const text = { contains: f.usuario, mode: 'insensitive' as const }
    where.OR = [{ userName: text }, { user: { email: text } }]
  }
  if (f.desde || f.hasta) {
    where.createdAt = {
      ...(f.desde ? { gte: new Date(`${f.desde}T05:00:00.000Z`) } : {}),
      ...(f.hasta ? { lt: new Date(new Date(`${f.hasta}T05:00:00.000Z`).getTime() + 86_400_000) } : {}),
    }
  }
  return where
}

export function auditSearch(f: AuditFilters, extra: Record<string, string> = {}): string {
  return new URLSearchParams({ ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), ...extra }).toString()
}

/** «INICIO_SESION» → «Inicio sesión». */
export function actionLabel(a: string): string {
  const s = a.toLowerCase().replace(/_/g, ' ').replace(/([cs])ion\b/g, '$1ión').replace(/\bclave\b/g, 'contraseña').replace(/\bauditoria\b/g, 'auditoría')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

export function detailText(details: unknown, max: number): string {
  if (!details || typeof details !== 'object') return ''
  const s = Object.entries(details as Record<string, unknown>).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(' · ')
  return s.length > max ? `${s.slice(0, max - 1)}…` : s
}
