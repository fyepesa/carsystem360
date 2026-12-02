// Alertas automáticas (reglas sobre datos reales) y contexto de negocio para el asistente de IA.
// Respeta el alcance por rol: el asesor solo ve sus cotizaciones/pedidos y cada bloque exige su permiso.
import type { Prisma } from '@prisma/client'
import type { CurrentUser } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { hasPermission } from '@/lib/rbac'
import { isAdvisorScoped } from '@/lib/scope'
import { formatCOP, formatDate } from '@/lib/format'

export const OPEN_QUOTE = ['NUEVA', 'EN_REVISION', 'PENDIENTE_INFO', 'COTIZADA', 'ENVIADA', 'EN_SEGUIMIENTO'] as const
const CLOSED_PQR = ['CERRADA', 'CERRADO', 'RESUELTA']

export interface AlertGroup {
  key: string
  title: string
  description: string
  href: string
  tone: 'orange' | 'red' | 'electric'
  items: { id: string; label: string; detail: string }[]
}

function quoteScope(user: CurrentUser): Prisma.QuotationWhereInput {
  if (hasPermission(user.role, 'quotes.view_all') || !isAdvisorScoped(user)) return { deletedAt: null }
  return { deletedAt: null, advisorCode: user.employeeCode ?? '__sin_codigo__' }
}
function orderScope(user: CurrentUser): Prisma.OrderWhereInput {
  if (hasPermission(user.role, 'orders.view_all') || !isAdvisorScoped(user)) return {}
  return { OR: [{ createdById: user.id }, { quotation: { advisorCode: user.employeeCode ?? '__sin_codigo__' } }] }
}

export async function buildAlerts(user: CurrentUser): Promise<AlertGroup[]> {
  const now = new Date()
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(user.role, p)
  const groups: AlertGroup[] = []

  const [products, quotes, orders, pqrs, countLines, pos] = await Promise.all([
    can('catalog.view') || can('inventory.view')
      ? prisma.product.findMany({ where: { deletedAt: null, active: true }, select: { id: true, sku: true, name: true, stockOnHand: true, stockReserved: true, minStock: true }, orderBy: { sku: 'asc' } })
      : Promise.resolve([]),
    can('quotes.view')
      ? prisma.quotation.findMany({
          where: { AND: [quoteScope(user), { status: { in: [...OPEN_QUOTE] }, validUntil: { lt: now } }] },
          select: { id: true, number: true, validUntil: true, total: true, status: true, customer: { select: { name: true } } },
          orderBy: { validUntil: 'asc' },
          take: 50,
        })
      : Promise.resolve([]),
    can('orders.view')
      ? prisma.order.findMany({
          where: { AND: [orderScope(user), { isHistorical: false, status: { notIn: ['CANCELADO', 'DEVUELTO'] }, paymentStatus: { not: 'PAGADO' } }] },
          select: { id: true, number: true, total: true, paidAmount: true, customer: { select: { name: true } } },
          orderBy: { date: 'asc' },
          take: 50,
        })
      : Promise.resolve([]),
    can('pqr.view')
      ? prisma.customerRequest.findMany({
          where: { status: { notIn: CLOSED_PQR }, dueDate: { lt: now } },
          select: { id: true, code: true, type: true, dueDate: true, priority: true, customer: { select: { name: true } } },
          orderBy: { dueDate: 'asc' },
          take: 50,
        })
      : Promise.resolve([]),
    can('inventory.view')
      ? prisma.inventoryCountLine.findMany({
          where: { status: 'PENDIENTE_INVESTIGACION' },
          select: { id: true, systemQty: true, physicalQty: true, difference: true, product: { select: { sku: true, name: true } } },
          orderBy: { difference: 'asc' },
        })
      : Promise.resolve([]),
    can('purchasing.view')
      ? prisma.purchaseOrder.findMany({ where: { status: { in: ['BORRADOR', 'ENVIADA'] } }, select: { id: true, number: true, total: true, createdAt: true, supplier: { select: { name: true } } }, orderBy: { createdAt: 'asc' } })
      : Promise.resolve([]),
  ])

  const low = products.filter((p) => p.stockOnHand - p.stockReserved <= p.minStock)
  if (products.length) groups.push({
    key: 'stock', title: 'Productos en o bajo el stock mínimo', href: '/admin/inventario', tone: 'orange',
    description: 'Disponible (sistema − reservado) menor o igual al mínimo configurado.',
    items: low.map((p) => ({ id: p.id, label: `${p.sku} · ${p.name}`, detail: `Disponible ${p.stockOnHand - p.stockReserved} · mínimo ${p.minStock}` })),
  })
  if (can('quotes.view')) groups.push({
    key: 'quotes', title: 'Cotizaciones abiertas con vigencia vencida', href: '/admin/cotizaciones', tone: 'red',
    description: 'Siguen abiertas aunque su fecha de vigencia ya pasó: cerrar como vencida o renovar.',
    items: quotes.map((q) => ({ id: q.id, label: `${q.number} · ${q.customer?.name ?? 'Sin cliente registrado'}`, detail: `Venció ${formatDate(q.validUntil)} · ${formatCOP(Number(q.total))}` })),
  })
  if (can('orders.view')) groups.push({
    key: 'payments', title: 'Pedidos con saldo por cobrar', href: '/admin/pedidos', tone: 'electric',
    description: 'Pedidos nuevos (no históricos) sin pago completo.',
    items: orders.map((o) => ({ id: o.id, label: `${o.number} · ${o.customer?.name ?? 'Venta de mostrador'}`, detail: `Saldo ${formatCOP(Number(o.total) - Number(o.paidAmount))}` })),
  })
  if (can('pqr.view')) groups.push({
    key: 'pqr', title: 'PQR abiertas fuera de plazo', href: '/admin/pqr', tone: 'red',
    description: 'Solicitudes sin cerrar cuya fecha límite ya pasó.',
    items: pqrs.map((r) => ({ id: r.id, label: `${r.code} · ${r.type} · ${r.customer?.name ?? 'Sin cliente'}`, detail: `Límite ${formatDate(r.dueDate)} · prioridad ${r.priority}` })),
  })
  if (can('inventory.view')) groups.push({
    key: 'count', title: 'Diferencias de inventario por investigar', href: '/admin/inventario', tone: 'orange',
    description: 'Líneas del conteo físico pendientes; no se ajustan automáticamente.',
    items: countLines.map((l) => ({ id: l.id, label: `${l.product.sku} · ${l.product.name}`, detail: `Sistema ${l.systemQty} · físico ${l.physicalQty} · diferencia ${l.difference}` })),
  })
  if (can('purchasing.view')) groups.push({
    key: 'purchases', title: 'Órdenes de compra por recibir', href: '/admin/compras', tone: 'electric',
    description: 'Órdenes en borrador o enviadas al proveedor sin recepción en bodega.',
    items: pos.map((p) => ({ id: p.id, label: `${p.number} · ${p.supplier.name}`, detail: `Creada ${formatDate(p.createdAt)} · ${formatCOP(Number(p.total))}` })),
  })
  return groups
}

/** Resumen de negocio en texto plano para el asistente. Solo datos reales del sistema. */
export async function buildBusinessContext(user: CurrentUser): Promise<string> {
  const can = (p: Parameters<typeof hasPermission>[1]) => hasPermission(user.role, p)
  const [alerts, products, quoteStatus, quoteChannel, orderAgg, campaigns, customers] = await Promise.all([
    buildAlerts(user),
    can('catalog.view')
      ? prisma.product.findMany({ where: { deletedAt: null, active: true }, select: { sku: true, name: true, price: true, stockOnHand: true, stockReserved: true, minStock: true, brand: true, category: { select: { name: true } } }, orderBy: { sku: 'asc' } })
      : Promise.resolve([]),
    can('quotes.view') ? prisma.quotation.groupBy({ by: ['status'], where: quoteScope(user), _count: { _all: true }, _sum: { total: true } }) : Promise.resolve([]),
    can('quotes.view')
      ? prisma.quotation.groupBy({ by: ['channel', 'status'], where: quoteScope(user), _count: { _all: true }, _sum: { total: true } })
      : Promise.resolve([]),
    can('orders.view') ? prisma.order.aggregate({ where: { AND: [orderScope(user), { status: { notIn: ['CANCELADO', 'DEVUELTO'] } }] }, _count: { _all: true }, _sum: { total: true } }) : Promise.resolve(null),
    can('marketing.view') ? prisma.campaign.findMany({ select: { code: true, name: true, channel: true, investment: true, salesAttributed: true, salesValueAttributed: true }, orderBy: { code: 'asc' } }) : Promise.resolve([]),
    can('crm.view') ? prisma.customer.count({ where: { deletedAt: null } }) : Promise.resolve(null),
  ])

  const lines: string[] = []
  lines.push(`Empresa: Carsystem Repuestos S.A.S., Medellín (Guayabal). Moneda COP. Fecha actual: ${formatDate(new Date())}.`)
  lines.push(`Usuario: ${user.name} (rol ${user.role}${isAdvisorScoped(user) ? ', solo ve su propia cartera' : ''}).`)
  if (customers != null) lines.push(`Clientes registrados: ${customers}.`)
  if (orderAgg) lines.push(`Pedidos válidos (no cancelados): ${orderAgg._count._all}, valor total ${formatCOP(Number(orderAgg._sum.total ?? 0))}. Los pedidos históricos V001–V044 suman sin IVA discriminado.`)
  if (quoteStatus.length) {
    lines.push('Cotizaciones por estado:')
    for (const q of quoteStatus) lines.push(`- ${q.status}: ${q._count._all} (${formatCOP(Number(q._sum.total ?? 0))})`)
  }
  if (quoteChannel.length) {
    // Mismo criterio del dashboard: ganadas = ACEPTADA o CONVERTIDA.
    const byChannel = new Map<string, { n: number; won: number; total: number }>()
    for (const q of quoteChannel) {
      const key = q.channel?.trim() || 'No registrado'
      const row = byChannel.get(key) ?? { n: 0, won: 0, total: 0 }
      row.n += q._count._all
      row.total += Number(q._sum.total ?? 0)
      if (q.status === 'ACEPTADA' || q.status === 'CONVERTIDA') row.won += q._count._all
      byChannel.set(key, row)
    }
    lines.push('Cotizaciones por canal de entrada (canal | cotizaciones | ganadas | valor cotizado):')
    for (const [c, r] of [...byChannel].sort((a, b) => b[1].n - a[1].n)) lines.push(`- ${c} | ${r.n} | ${r.won} | ${formatCOP(r.total)}`)
  }
  if (products.length) {
    lines.push('Catálogo (SKU | producto | categoría | marca | precio sin IVA | disponible | mínimo):')
    for (const p of products) lines.push(`- ${p.sku} | ${p.name} | ${p.category.name} | ${p.brand ?? 'No registrada'} | ${formatCOP(Number(p.price))} | ${p.stockOnHand - p.stockReserved} | ${p.minStock}`)
    lines.push('Nota: el stock del sistema no se ajusta automáticamente por el conteo físico; las diferencias están en investigación.')
  }
  if (campaigns.length) {
    lines.push('Campañas (código | nombre | canal | inversión | ventas atribuidas | valor atribuido):')
    for (const c of campaigns) lines.push(`- ${c.code} | ${c.name} | ${c.channel} | ${formatCOP(Number(c.investment))} | ${c.salesAttributed ?? 'No registrado'} | ${c.salesValueAttributed != null ? formatCOP(Number(c.salesValueAttributed)) : 'No registrado'}`)
  }
  for (const g of alerts) {
    lines.push(`Alerta «${g.title}»: ${g.items.length} caso(s).`)
    for (const i of g.items.slice(0, 15)) lines.push(`- ${i.label}: ${i.detail}`)
  }
  return lines.join('\n')
}
