// Bandeja de aprobaciones: lo que espera una decisión de quien la consulta (Gerencia, Coordinación, Administración).
import type { Prisma } from '@prisma/client'
import type { CurrentUser } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { DISCOUNT_PREFIX, QUOTE_FILTERS } from '@/lib/filtros'
import { maxDiscountPct } from '@/lib/price-rules'
import { can } from '@/lib/rbac'
import { quoteScope } from '@/lib/scope'
import { discountFromTitle } from '@/lib/seguimiento'
import { minMarginPct } from '@/lib/settings'

export const APPROVALS_HREF = '/admin/dashboard?vista=aprobaciones'
export const OPEN_DIFFERENCE_WHERE = { status: { in: ['PENDIENTE_INVESTIGACION', 'EN_INVESTIGACION'] } } satisfies Prisma.InventoryCountLineWhereInput

const discountWhere = (user: CurrentUser): Prisma.QuotationWhereInput => ({ AND: [quoteScope(user), QUOTE_FILTERS.descuentos.where()] })

export const canApproveAny = (user: CurrentUser) => can(user, 'quotes.approve_discount') || can(user, 'inventory.adjust_approve')

export async function countApprovals(user: CurrentUser): Promise<number> {
  const [d, i] = await Promise.all([
    can(user, 'quotes.approve_discount') ? prisma.quotation.count({ where: discountWhere(user) }) : 0,
    can(user, 'inventory.adjust_approve') ? prisma.inventoryCountLine.count({ where: OPEN_DIFFERENCE_WHERE }) : 0,
  ])
  return d + i
}

export async function pendingDiscounts(user: CurrentUser) {
  const [min, quotes] = await Promise.all([
    minMarginPct(),
    prisma.quotation.findMany({
      where: discountWhere(user), orderBy: { validUntil: 'asc' }, take: 100,
      select: {
        id: true, number: true, total: true, validUntil: true,
        customer: { select: { name: true } }, advisor: { select: { label: true, user: { select: { name: true } } } },
        items: { select: { quantity: true, unitPrice: true, product: { select: { cost: true, taxRate: true } } } },
        tasks: { where: { status: 'PENDIENTE', title: { startsWith: DISCOUNT_PREFIX } }, take: 1, select: { title: true, description: true, createdAt: true, createdBy: { select: { name: true } } } },
      },
    }),
  ])
  return quotes.map((q) => {
    const task = q.tasks[0]
    const asked = discountFromTitle(task?.title ?? '') ?? 0
    return {
      id: q.id, number: q.number, customer: q.customer?.name ?? 'Mostrador', total: Number(q.total), validUntil: q.validUntil, asked,
      requester: task?.createdBy?.name ?? q.advisor?.user?.name ?? q.advisor?.label ?? 'El asesor', reason: task?.description ?? null, askedAt: task?.createdAt ?? null,
      // El descuento se aplica igual a todas las líneas: el tope lo pone la de menor margen.
      max: q.items.length ? Math.min(...q.items.map((i) => maxDiscountPct(Number(i.unitPrice), i.product.cost === null ? null : Number(i.product.cost), min))) : 0,
      totalAfter: q.items.reduce((s, i) => s + i.quantity * Number(i.unitPrice) * (1 - asked / 100) * (1 + Number(i.product.taxRate) / 100), 0),
    }
  })
}

export async function pendingDifferences() {
  const lines = await prisma.inventoryCountLine.findMany({
    where: OPEN_DIFFERENCE_WHERE, orderBy: { difference: 'asc' }, take: 100,
    select: {
      id: true, systemQty: true, physicalQty: true, difference: true, status: true, resolutionNote: true,
      product: { select: { sku: true, name: true, cost: true } }, count: { select: { code: true, countDate: true, warehouse: { select: { name: true } } } },
    },
  })
  return lines.map((l) => ({ ...l, warehouse: l.count.warehouse?.name ?? 'Bodega principal', value: l.product.cost === null ? null : l.difference * Number(l.product.cost) }))
}
