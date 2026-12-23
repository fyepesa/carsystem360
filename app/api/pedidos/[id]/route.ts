import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { can } from '@/lib/rbac'
import { formatCOP, formatDate, formatDateTime } from '@/lib/format'
import { orderInScope } from '@/lib/scope'
import { STATUS_LABEL } from '@/lib/logistics'
import type { DetailPayload } from '@/components/admin/detail-dialog'
import { badRequest, optText, parseBody, serverError } from '@/lib/api'
import { ORDER_SETTABLE } from '@/lib/catalogs'

export const dynamic = 'force-dynamic'

const schema = z.object({
  status: z.enum(ORDER_SETTABLE, { error: 'Seleccione un estado válido.' }),
  note: optText(300),
})

const ORDER_LABEL: Record<string, string> = {
  PENDIENTE: 'Pendiente', CONFIRMADO: 'Confirmado', PREPARACION: 'En preparación', DESPACHADO: 'Despachado',
  ENTREGADO: 'Entregado', PARCIAL: 'Entrega parcial', CANCELADO: 'Cancelado', DEVUELTO: 'Devuelto', HISTORICO: 'Histórico',
}

// Transiciones permitidas por esta acción (el despacho y la cancelación tienen acciones propias).
const ALLOWED: Record<string, string[]> = {
  PENDIENTE: ['CONFIRMADO', 'PREPARACION'],
  CONFIRMADO: ['PENDIENTE', 'PREPARACION'],
  PREPARACION: ['CONFIRMADO'],
  DESPACHADO: ['ENTREGADO'],
}

/** Detalle de un pedido: líneas con ubicación en bodega, entregas, pagos e historial (orders.view, dentro del alcance). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('orders.view')
  if (!g.ok) return g.response
  const { id } = await params
  try {
    if (!(await orderInScope(g.user, id))) return badRequest('El pedido no existe o no está a su cargo.', 404)
    const o = await prisma.order.findUniqueOrThrow({
      where: { id },
      select: {
        number: true, date: true, channel: true, notes: true, total: true, paidAmount: true, deliveryAddress: true, cancelReason: true,
        customer: { select: { code: true, name: true, phone: true } }, warehouse: { select: { name: true } }, quotation: { select: { number: true, vehicleText: true } },
        items: { orderBy: { createdAt: 'asc' }, select: { id: true, description: true, quantity: true, quantityReturned: true, lineTotal: true, product: { select: { sku: true, location: { select: { code: true } } } } } },
        payments: { orderBy: { paidAt: 'asc' }, select: { amount: true, method: true, reference: true, paidAt: true } },
        deliveries: { orderBy: { scheduledFor: 'asc' }, select: { status: true, scheduledFor: true, address: true, neighborhood: true, courier: true, receivedBy: true, incident: true } },
        history: { orderBy: { createdAt: 'asc' }, select: { toStatus: true, note: true, userName: true, createdAt: true } },
      },
    })
    // Bodega y Logística ven qué preparar y entregar; los valores solo quien vende, cobra o contabiliza.
    const money = can(g.user, 'quotes.view') || can(g.user, 'payments.register') || can(g.user, 'accounting.view')
    const payload: DetailPayload = {
      facts: [
        { label: 'Cliente', value: o.customer ? `${o.customer.code} · ${o.customer.name}` : 'Mostrador' },
        ...(o.customer?.phone ? [{ label: 'Teléfono', value: o.customer.phone }] : []),
        { label: 'Fecha', value: formatDate(o.date) },
        ...(o.warehouse ? [{ label: 'Bodega', value: o.warehouse.name }] : []),
        ...(o.channel ? [{ label: 'Canal', value: o.channel }] : []),
        ...(o.quotation ? [{ label: 'Cotización', value: o.quotation.number }] : []),
        ...(o.quotation?.vehicleText ? [{ label: 'Vehículo', value: o.quotation.vehicleText }] : []),
        ...(o.deliveryAddress ? [{ label: 'Dirección', value: o.deliveryAddress }] : []),
        ...(money ? [{ label: 'Total', value: formatCOP(Number(o.total)) }, { label: 'Pagado', value: formatCOP(Number(o.paidAmount)) }] : []),
        ...(o.notes ? [{ label: 'Notas', value: o.notes }] : []),
        ...(o.cancelReason ? [{ label: 'Motivo de cancelación', value: o.cancelReason }] : []),
      ],
      columns: ['SKU', 'Producto', 'Ubicación', 'Cantidad', ...(money ? ['Total línea'] : [])],
      lines: o.items.map((i) => ({ id: i.id, cells: [i.product.sku, i.description, i.product.location?.code ?? 'Sin ubicación', `${i.quantity}${i.quantityReturned ? ` (${i.quantityReturned} devuelta${i.quantityReturned === 1 ? '' : 's'})` : ''}`, ...(money ? [formatCOP(Number(i.lineTotal))] : [])] })),
      sections: [
        { title: 'Entregas', items: o.deliveries.map((d) => ({ title: `${STATUS_LABEL[d.status] ?? d.status} · ${formatDate(d.scheduledFor)}`, detail: [d.address, d.neighborhood, d.courier && `Mensajero: ${d.courier}`, d.receivedBy && `Recibió: ${d.receivedBy}`, d.incident && `Novedad: ${d.incident}`].filter(Boolean).join(' · ') })) },
        ...(money ? [{ title: 'Pagos', items: o.payments.map((p) => ({ title: `${formatCOP(Number(p.amount))} · ${p.method}`, detail: [formatDate(p.paidAt), p.reference].filter(Boolean).join(' · ') })) }] : []),
        { title: 'Historial', items: o.history.map((h) => ({ title: `${ORDER_LABEL[h.toStatus] ?? h.toStatus} · ${formatDateTime(h.createdAt)}`, detail: [h.note, h.userName].filter(Boolean).join(' · ') })) },
      ].filter((s) => s.items.length),
    }
    return NextResponse.json(payload)
  } catch (e) {
    return serverError('Error consultando pedido', e)
  }
}

/** Cambia el estado de un pedido (orders.manage; con orders.prepare, solo de confirmado a en preparación). No afecta inventario (eso lo hacen despachar/cancelar). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard()
  if (!g.ok) return g.response
  const manage = can(g.user, 'orders.manage')
  if (!manage && !can(g.user, 'orders.prepare')) return badRequest('No tiene permiso para realizar esta acción.', 403)
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const o = await prisma.order.findUnique({ where: { id }, select: { id: true, number: true, status: true, isHistorical: true } })
    if (!o) return badRequest('El pedido no existe.', 404)
    if (o.isHistorical) return badRequest('Los pedidos históricos no se pueden modificar.', 409)
    if (!manage && !(o.status === 'CONFIRMADO' && d.status === 'PREPARACION')) return badRequest('Bodega solo puede pasar un pedido confirmado a preparación.', 403)
    if (o.status === d.status) return badRequest('El pedido ya está en ese estado.')
    const allowed = ALLOWED[o.status] ?? []
    if (!allowed.includes(d.status)) return badRequest(`No se permite pasar de ${o.status} a ${d.status} desde aquí. Use Despachar o Cancelar según corresponda.`, 409)

    // Cambio condicionado al estado leído: si otro usuario despachó o canceló el pedido entretanto, no se pisa.
    const changed = await prisma.$transaction(async (tx) => {
      const r = await tx.order.updateMany({ where: { id, status: o.status, isHistorical: false }, data: { status: d.status as never, ...(d.status === 'ENTREGADO' ? { deliveredAt: new Date() } : {}) } })
      if (r.count === 0) return false
      await tx.orderStatusHistory.create({ data: { orderId: id, fromStatus: o.status as never, toStatus: d.status as never, note: d.note ?? null, userName: g.user.name } })
      return true
    })
    if (!changed) return badRequest('Otro usuario cambió el estado del pedido. Actualice la página e intente de nuevo.', 409)
    await audit(g.user, 'CAMBIAR_ESTADO_PEDIDO', 'Order', id, { numero: o.number, de: o.status, a: d.status })
    return NextResponse.json({ message: `Pedido ${o.number} ahora está ${d.status}.` })
  } catch (e) {
    return serverError('Error cambiando estado de pedido', e)
  }
}
