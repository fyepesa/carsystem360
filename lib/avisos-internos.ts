// Avisos internos (campana): llegan a las personas que pueden actuar, según sus permisos vigentes.
import { getAccessContext } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { ROLE_CODES, hasPermission, isStaffRole, type AccessContext, type PermissionCode, type RoleCode } from '@/lib/rbac'

export interface Aviso {
  type: string
  title: string
  message: string
  link: string
}

/**
 * Roles internos que tienen el permiso en la empresa (con los permisos personalizados por el administrador).
 * El Administrador tiene todos los permisos: solo recibe el aviso si ningún otro rol puede atenderlo.
 */
export function rolesToNotify(permission: PermissionCode, ctx?: AccessContext): RoleCode[] {
  const roles = ROLE_CODES.filter((r) => isStaffRole(r) && hasPermission(r, permission, ctx))
  const operative = roles.filter((r) => r !== 'ADMIN')
  return operative.length ? operative : roles
}

/** Avisa a quienes tienen el permiso, menos a quien hizo la acción. Fuera de transacciones; nunca lanza error. */
export async function notifyPermission(permission: PermissionCode, aviso: Aviso, exceptUserId?: string): Promise<number> {
  try {
    const roles = rolesToNotify(permission, await getAccessContext())
    const active = { active: true, deletedAt: null }
    let users = await prisma.user.findMany({ where: { ...active, roleCode: { in: roles } }, select: { id: true } })
    // Empresa pequeña: el rol existe pero nadie lo ocupa; atiende el administrador.
    if (!users.length) users = await prisma.user.findMany({ where: { ...active, roleCode: 'ADMIN' }, select: { id: true } })
    return await send(users.map((u) => u.id).filter((id) => id !== exceptUserId), aviso)
  } catch (e) {
    console.error('No se pudo enviar el aviso interno', e)
    return 0
  }
}

/** Avisa a los responsables comerciales del pedido: quien lo creó y el asesor de la cotización. */
export async function notifyOrderOwners(orderId: string, aviso: Aviso, exceptUserId?: string): Promise<number> {
  try {
    const o = await prisma.order.findUnique({ where: { id: orderId }, select: { createdById: true, quotation: { select: { advisorCode: true } } } })
    if (!o) return 0
    const code = o.quotation?.advisorCode
    const or = [...(o.createdById ? [{ id: o.createdById }] : []), ...(code ? [{ employeeCode: code }] : [])]
    if (!or.length) return 0
    const users = await prisma.user.findMany({ where: { active: true, deletedAt: null, OR: or }, select: { id: true, roleCode: true } })
    return await send(users.filter((u) => isStaffRole(u.roleCode) && u.id !== exceptUserId).map((u) => u.id), aviso)
  } catch (e) {
    console.error('No se pudo avisar a los responsables del pedido', e)
    return 0
  }
}

/** Avisa al asesor de la cotización; si no tiene o no está activo, a quienes convierten cotizaciones en pedidos. */
export async function notifyQuoteOwner(advisorCode: string | null, aviso: Aviso): Promise<number> {
  try {
    const u = advisorCode ? await prisma.user.findFirst({ where: { employeeCode: advisorCode, active: true, deletedAt: null }, select: { id: true } }) : null
    return u ? await send([u.id], aviso) : await notifyPermission('quotes.convert', aviso)
  } catch (e) {
    console.error('No se pudo avisar al asesor de la cotización', e)
    return 0
  }
}

/** Avisa a personas concretas. Fuera de transacciones; nunca lanza error. */
export async function notifyUsers(ids: string[], aviso: Aviso): Promise<number> {
  try {
    return await send(ids, aviso)
  } catch (e) {
    console.error('No se pudo enviar el aviso interno', e)
    return 0
  }
}

async function send(ids: string[], aviso: Aviso): Promise<number> {
  if (!ids.length) return 0
  await prisma.notification.createMany({ data: ids.map((userId) => ({ userId, ...aviso })) })
  return ids.length
}

/** Pedido nuevo con stock reservado: lo prepara y despacha Bodega. */
export function notifyNewOrder(order: { number: string; units: number }, exceptUserId?: string) {
  return notifyPermission('orders.prepare', {
    type: 'PEDIDO_NUEVO', title: `Pedido ${order.number} por preparar`,
    message: `${order.units} unidad(es) reservadas. Revise el detalle, prepare y despache.`, link: '/admin/pedidos?filtro=por_despachar',
  }, exceptUserId)
}
