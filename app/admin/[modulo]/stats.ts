import { prisma } from '@/lib/db'
import { formatCOP, formatInt } from '@/lib/format'
import type { CurrentUser } from '@/lib/authz'
import { hasPermission } from '@/lib/rbac'

export type Tone = 'navy' | 'electric' | 'turquoise' | 'orange' | 'red'
export interface ModuleStat {
  label: string
  value: string
  hint?: string
  tone: Tone
}

const n = (v: unknown) => formatInt(Number(v ?? 0))

/** Conteos reales por módulo (solo lectura). */
export async function moduleStats(key: string, user: CurrentUser): Promise<ModuleStat[]> {
  const ownQuotes = !hasPermission(user.role, 'quotes.view_all') && user.role === 'ASESOR'
  const advisorFilter = ownQuotes ? { advisorCode: user.employeeCode ?? '__sin_codigo__' } : {}

  switch (key) {
    case 'crm': {
      const [customers, talleres, vehicles, interactions, anon] = await Promise.all([
        prisma.customer.count({ where: { deletedAt: null } }),
        prisma.customer.count({ where: { deletedAt: null, type: 'TALLER' } }),
        prisma.customerVehicle.count(),
        prisma.interaction.count(),
        prisma.interaction.count({ where: { customerId: null } }),
      ])
      return [
        { label: 'Clientes registrados', value: n(customers), tone: 'navy' },
        { label: 'Talleres', value: n(talleres), tone: 'electric' },
        { label: 'Vehículos de clientes', value: n(vehicles), tone: 'turquoise' },
        { label: 'Contactos sin cliente identificado', value: n(anon), hint: `de ${n(interactions)} interacciones`, tone: 'orange' },
      ]
    }
    case 'catalog': {
      const [products, categories, compat, needsConfirm] = await Promise.all([
        prisma.product.count({ where: { deletedAt: null } }),
        prisma.productCategory.count(),
        prisma.vehicleCompatibility.count(),
        prisma.product.count({ where: { deletedAt: null, compatibilityNeedsConfirmation: true } }),
      ])
      return [
        { label: 'Productos activos', value: n(products), tone: 'navy' },
        { label: 'Categorías', value: n(categories), tone: 'electric' },
        { label: 'Compatibilidades vehículo', value: n(compat), tone: 'turquoise' },
        { label: 'Compatibilidad por confirmar', value: n(needsConfirm), tone: 'orange' },
      ]
    }
    case 'inventory': {
      const [agg, pending, movements, low] = await Promise.all([
        prisma.product.aggregate({ where: { deletedAt: null }, _sum: { stockOnHand: true, stockReserved: true } }),
        prisma.inventoryCountLine.count({ where: { status: 'PENDIENTE_INVESTIGACION' } }),
        prisma.inventoryMovement.count(),
        prisma.product.count({ where: { deletedAt: null, stockOnHand: { lte: prisma.product.fields.minStock } } }),
      ])
      return [
        { label: 'Unidades en sistema', value: n(agg?._sum?.stockOnHand), tone: 'navy' },
        { label: 'Unidades reservadas', value: n(agg?._sum?.stockReserved), tone: 'electric' },
        { label: 'SKU pendientes de investigación', value: n(pending), hint: 'Sin ajuste automático', tone: 'orange' },
        { label: 'SKU en o bajo mínimo', value: n(low), hint: `${n(movements)} movimientos registrados`, tone: 'red' },
      ]
    }
    case 'quotes': {
      const [total, won, lost, noAdvisor] = await Promise.all([
        prisma.quotation.count({ where: { deletedAt: null, ...advisorFilter } }),
        prisma.quotation.count({ where: { deletedAt: null, status: { in: ['ACEPTADA', 'CONVERTIDA'] }, ...advisorFilter } }),
        prisma.quotation.count({ where: { deletedAt: null, status: { in: ['RECHAZADA', 'VENCIDA'] }, ...advisorFilter } }),
        ownQuotes ? Promise.resolve(0) : prisma.quotation.count({ where: { deletedAt: null, advisorCode: null } }),
      ])
      const stats: ModuleStat[] = [
        { label: ownQuotes ? 'Sus cotizaciones' : 'Cotizaciones', value: n(total), tone: 'navy' },
        { label: 'Ganadas', value: n(won), tone: 'turquoise' },
        { label: 'Perdidas', value: n(lost), tone: 'red' },
      ]
      if (!ownQuotes) stats.push({ label: 'Sin asesor asignado', value: n(noAdvisor), tone: 'orange' })
      return stats
    }
    case 'orders': {
      const [count, agg, payments, historic] = await Promise.all([
        prisma.order.count(),
        prisma.order.aggregate({ _sum: { total: true } }),
        prisma.payment.count(),
        prisma.order.count({ where: { isHistorical: true } }),
      ])
      return [
        { label: 'Pedidos', value: n(count), tone: 'navy' },
        { label: 'Valor total', value: formatCOP(Number(agg?._sum?.total ?? 0)), hint: 'COP sin IVA', tone: 'turquoise' },
        { label: 'Pedidos históricos', value: n(historic), hint: 'Importados de ventas.csv', tone: 'electric' },
        { label: 'Pagos registrados', value: n(payments), tone: 'orange' },
      ]
    }
    case 'logistics': {
      const [deliveries, routes, delivered] = await Promise.all([
        prisma.delivery.count(),
        prisma.deliveryRoute.count(),
        prisma.delivery.count({ where: { deliveredAt: { not: null } } }),
      ])
      return [
        { label: 'Entregas', value: n(deliveries), tone: 'navy' },
        { label: 'Rutas', value: n(routes), tone: 'electric' },
        { label: 'Entregadas', value: n(delivered), tone: 'turquoise' },
      ]
    }
    case 'comms': {
      const [total, anon, open] = await Promise.all([
        prisma.interaction.count(),
        prisma.interaction.count({ where: { customerId: null } }),
        prisma.interaction.count({ where: { status: { notIn: ['Cerrada', 'CERRADA', 'Cerrado', 'CERRADO'] } } }),
      ])
      return [
        { label: 'Interacciones', value: n(total), tone: 'navy' },
        { label: 'Sin cliente identificado', value: n(anon), tone: 'orange' },
        { label: 'No cerradas', value: n(open), tone: 'electric' },
      ]
    }
    case 'marketing': {
      const [campaigns, pubs, agg] = await Promise.all([
        prisma.campaign.count(),
        prisma.publication.count(),
        prisma.campaign.aggregate({ _sum: { investment: true } }),
      ])
      return [
        { label: 'Campañas', value: n(campaigns), tone: 'navy' },
        { label: 'Publicaciones', value: n(pubs), tone: 'electric' },
        { label: 'Inversión registrada', value: formatCOP(Number(agg?._sum?.investment ?? 0)), tone: 'turquoise' },
      ]
    }
    case 'pqr': {
      const [total, open, warranties] = await Promise.all([
        prisma.customerRequest.count(),
        prisma.customerRequest.count({ where: { status: { notIn: ['CERRADA', 'CERRADO', 'RESUELTA'] } } }),
        prisma.warranty.count(),
      ])
      return [
        { label: 'PQR registradas', value: n(total), tone: 'navy' },
        { label: 'PQR abiertas', value: n(open), tone: 'orange' },
        { label: 'Garantías', value: n(warranties), tone: 'turquoise' },
      ]
    }
    case 'purchasing': {
      const [suppliers, pos] = await Promise.all([prisma.supplier.count(), prisma.purchaseOrder.count()])
      return [
        { label: 'Proveedores', value: n(suppliers), tone: 'navy' },
        { label: 'Órdenes de compra', value: n(pos), tone: 'electric' },
      ]
    }
    case 'bi': {
      const [customers, quotes, orders] = await Promise.all([
        prisma.customer.count({ where: { deletedAt: null } }),
        prisma.quotation.count({ where: { deletedAt: null } }),
        prisma.order.aggregate({ _sum: { total: true }, _count: { _all: true } }),
      ])
      return [
        { label: 'Clientes', value: n(customers), tone: 'navy' },
        { label: 'Cotizaciones analizables', value: n(quotes), tone: 'electric' },
        { label: 'Ventas históricas', value: formatCOP(Number(orders?._sum?.total ?? 0)), hint: `${n(orders?._count?._all)} pedidos`, tone: 'turquoise' },
      ]
    }
    case 'ai': {
      const [events, notifications] = await Promise.all([prisma.integrationEvent.count(), prisma.notification.count()])
      return [
        { label: 'Eventos de integración', value: n(events), tone: 'navy' },
        { label: 'Notificaciones generadas', value: n(notifications), tone: 'electric' },
      ]
    }
    case 'settings': {
      const [settings, audits, imports] = await Promise.all([
        prisma.systemSetting.count(),
        prisma.auditLog.count(),
        prisma.importBatch.count(),
      ])
      return [
        { label: 'Parámetros del sistema', value: n(settings), tone: 'navy' },
        { label: 'Registros de auditoría', value: n(audits), tone: 'electric' },
        { label: 'Archivos importados', value: n(imports), tone: 'turquoise' },
      ]
    }
    default:
      return []
  }
}
