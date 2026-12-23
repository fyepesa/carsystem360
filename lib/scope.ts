// Alcance de datos por rol: el asesor (sin crm.view_all) solo trabaja con sus clientes.
import type { Prisma } from '@prisma/client'
import type { CurrentUser } from '@/lib/authz'
import { can } from '@/lib/rbac'
import { prisma } from '@/lib/db'

export const isAdvisorScoped = (user: CurrentUser) => user.role === 'ASESOR'

/** Cartera de una persona: clientes que registró, con cotizaciones o interacciones suyas, o con un seguimiento pendiente a su cargo. */
function ownCustomers(user: CurrentUser): Prisma.CustomerWhereInput {
  const code = user.employeeCode ?? '__sin_codigo__'
  return {
    deletedAt: null,
    OR: [
      { createdById: user.id }, { quotations: { some: { advisorCode: code } } }, { interactions: { some: { advisorCode: code } } },
      { tasks: { some: { assignedToId: user.id, status: 'PENDIENTE' } } },
    ],
  }
}

export function customerScope(user: CurrentUser): Prisma.CustomerWhereInput {
  return can(user, 'crm.view_all') || !isAdvisorScoped(user) ? { deletedAt: null } : ownCustomers(user)
}

/** Clientes visibles en el CRM (lista, ficha y búsqueda): sin crm.view_all, solo la cartera propia, sea cual sea el rol. */
export function crmScope(user: CurrentUser): Prisma.CustomerWhereInput {
  return can(user, 'crm.view_all') ? { deletedAt: null } : ownCustomers(user)
}

/** Opciones de cliente para formularios, limitadas al alcance del usuario. */
export async function customerOptions(user: CurrentUser) {
  const list = await prisma.customer.findMany({ where: customerScope(user), orderBy: { code: 'asc' }, select: { id: true, code: true, name: true } })
  return list.map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` }))
}

/** Verifica que el cliente indicado exista y esté dentro del alcance del usuario. */
export async function customerInScope(user: CurrentUser, customerId: string) {
  return prisma.customer.findFirst({ where: { AND: [{ id: customerId }, customerScope(user)] }, select: { id: true, code: true } })
}

/** Código de colaborador válido del usuario (o null si no tiene uno registrado). */
export async function ownEmployeeCode(user: CurrentUser): Promise<string | null> {
  if (!user.employeeCode) return null
  const e = await prisma.employee.findUnique({ where: { code: user.employeeCode }, select: { code: true } })
  return e?.code ?? null
}

/** Pedidos visibles: el asesor solo los que creó o los que salieron de sus cotizaciones. */
export function orderScope(user: CurrentUser): Prisma.OrderWhereInput {
  if (can(user, 'orders.view_all') || !isAdvisorScoped(user)) return {}
  return { OR: [{ createdById: user.id }, { quotation: { advisorCode: user.employeeCode ?? '__sin_codigo__' } }] }
}

/** Verifica que el pedido exista y esté dentro del alcance del usuario. */
export async function orderInScope(user: CurrentUser, orderId: string) {
  return prisma.order.findFirst({ where: { AND: [{ id: orderId }, orderScope(user)] }, select: { id: true } })
}

/** PQR visibles: el asesor solo las suyas y las que no tienen responsable. */
export function requestScope(user: CurrentUser): Prisma.CustomerRequestWhereInput {
  return isAdvisorScoped(user) ? { OR: [{ responsibleCode: user.employeeCode ?? '__sin_codigo__' }, { responsibleCode: null }] } : {}
}

/** Cotizaciones visibles: el asesor las suyas y las automáticas que aún no tienen asesor (para poder cerrarlas). */
export function quoteScope(user: CurrentUser): Prisma.QuotationWhereInput {
  if (can(user, 'quotes.view_all') || !isAdvisorScoped(user)) return { deletedAt: null }
  return { deletedAt: null, OR: [{ advisorCode: user.employeeCode ?? '__sin_codigo__' }, { advisorCode: null, sourceFile: 'auto' }] }
}

/** Interacciones visibles: el asesor las suyas y las abiertas sin asesor. */
export function interactionScope(user: CurrentUser): Prisma.InteractionWhereInput {
  return isAdvisorScoped(user) ? { OR: [{ advisorCode: user.employeeCode ?? '__sin_codigo__' }, { advisorCode: null, status: 'ABIERTA' }] } : {}
}
