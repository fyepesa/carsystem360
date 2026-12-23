// Agenda de seguimiento y solicitudes de descuento. Ambas usan FollowUpTask; el inicio del título distingue cada clase:
//   «Recordatorio n/2 COT-…» → correo automático (lib/marketing.ts, lo leen los KPI)
//   «Descuento 5 % COT-…»    → solicitud de descuento de una cotización
//   cualquier otro            → seguimiento creado por una persona
import type { Prisma } from '@prisma/client'
import { getAccessContext, type CurrentUser } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { DISCOUNT_PREFIX, MANUAL_TASK_WHERE, REMINDER_PREFIX } from '@/lib/filtros'
import { ROLE_CODES, can, hasPermission, isStaffRole } from '@/lib/rbac'

/** Un seguimiento escrito por una persona no puede confundirse con un recordatorio automático ni con un descuento. */
export function followUpTitle(title: string): string {
  const reserved = [REMINDER_PREFIX, DISCOUNT_PREFIX.trim()].some((p) => title.toLowerCase().startsWith(p.toLowerCase()))
  return reserved ? `Seguimiento: ${title}` : title
}

export const discountTitle = (pct: number, number: string) => `${DISCOUNT_PREFIX}${pct} % ${number}`

/** Porcentaje pedido en una solicitud de descuento, o null si el título no es de una solicitud. */
export function discountFromTitle(title: string): number | null {
  if (!title.startsWith(DISCOUNT_PREFIX)) return null
  const n = Number.parseFloat(title.slice(DISCOUNT_PREFIX.length))
  return Number.isFinite(n) && n > 0 && n <= 100 ? n : null
}

/** Seguimientos visibles: quien ve todos los clientes o asigna tareas los ve todos; los demás, los suyos. */
export function taskScope(user: CurrentUser): Prisma.FollowUpTaskWhereInput {
  const all = can(user, 'tasks.assign') || can(user, 'crm.view_all')
  return { AND: [MANUAL_TASK_WHERE, all ? {} : { assignedToId: user.id }] }
}

/** Puede cerrar o reprogramar: el responsable, o quien asigna tareas. */
export const canManageTask = (user: CurrentUser, task: { assignedToId: string | null }) => task.assignedToId === user.id || can(user, 'tasks.assign')

/** Personas activas que pueden atender un seguimiento (permiso para editar clientes). */
export async function followUpUsers(): Promise<{ id: string; name: string; employeeCode: string | null }[]> {
  const ctx = await getAccessContext()
  const roles = ROLE_CODES.filter((r) => isStaffRole(r) && hasPermission(r, 'crm.edit', ctx))
  const users = await prisma.user.findMany({
    where: { active: true, deletedAt: null, roleCode: { in: roles } }, orderBy: { name: 'asc' },
    select: { id: true, name: true, email: true, employeeCode: true },
  })
  return users.map((u) => ({ id: u.id, name: u.name ?? u.email, employeeCode: u.employeeCode }))
}
