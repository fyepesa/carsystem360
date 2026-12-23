import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard } from '@/lib/authz'
import { badRequest, serverError } from '@/lib/api'
import { formatCOP, formatDate, formatDateTime } from '@/lib/format'
import { ORDER_LABEL, deliveryLabel } from '@/lib/portal'
import type { DetailPayload } from '@/components/admin/detail-dialog'

export const dynamic = 'force-dynamic'

/** Detalle y seguimiento de un pedido propio (portal.own): sin notas internas, nombres del equipo ni bodega. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('portal.own')
  if (!g.ok) return g.response
  if (!g.user.customerId) return badRequest('Su cuenta no está vinculada a una ficha de cliente.', 403)
  const { id } = await params
  try {
    const o = await prisma.order.findFirst({
      where: { id, customerId: g.user.customerId },
      select: {
        date: true, status: true, subtotal: true, discount: true, tax: true, total: true, paidAmount: true, isHistorical: true, deliveryAddress: true,
        quotation: { select: { number: true } },
        items: { orderBy: { createdAt: 'asc' }, select: { id: true, description: true, quantity: true, quantityReturned: true, unitPrice: true, lineTotal: true, product: { select: { sku: true } } } },
        history: { orderBy: { createdAt: 'asc' }, select: { toStatus: true, createdAt: true } },
        payments: { orderBy: { paidAt: 'asc' }, select: { amount: true, method: true, paidAt: true } },
        deliveries: { orderBy: { createdAt: 'asc' }, select: { status: true, scheduledFor: true, windowStart: true, windowEnd: true, deliveredAt: true, receivedBy: true } },
      },
    })
    if (!o) return badRequest('El pedido no existe.', 404)
    const owes = !o.isHistorical && !['CANCELADO', 'DEVUELTO'].includes(o.status)
    const payload: DetailPayload = {
      facts: [
        { label: 'Estado', value: ORDER_LABEL[o.status] ?? o.status }, { label: 'Fecha', value: formatDate(o.date) },
        ...(o.quotation ? [{ label: 'Cotización', value: o.quotation.number }] : []), ...(o.deliveryAddress ? [{ label: 'Dirección de entrega', value: o.deliveryAddress }] : []),
        { label: 'Subtotal', value: formatCOP(Number(o.subtotal)) },
        ...(Number(o.discount) > 0 ? [{ label: 'Descuento', value: formatCOP(Number(o.discount)) }] : []),
        { label: 'IVA', value: formatCOP(Number(o.tax)) }, { label: 'Total', value: formatCOP(Number(o.total)) },
        ...(owes ? [{ label: 'Pagado', value: formatCOP(Number(o.paidAmount)) }, { label: 'Saldo pendiente', value: formatCOP(Math.max(0, Number(o.total) - Number(o.paidAmount))) }] : []),
      ],
      columns: ['Referencia', 'Producto', 'Cantidad', 'Precio', 'Total'],
      lines: o.items.map((i) => ({ id: i.id, cells: [i.product.sku, i.description, `${i.quantity}${i.quantityReturned ? ` (${i.quantityReturned} devuelta${i.quantityReturned === 1 ? '' : 's'})` : ''}`, formatCOP(Number(i.unitPrice)), formatCOP(Number(i.lineTotal))] })),
      sections: [
        {
          title: 'Entrega',
          items: o.deliveries.map((d) => ({
            title: deliveryLabel(d.status),
            detail: d.status === 'ENTREGADA'
              ? [d.deliveredAt && formatDateTime(d.deliveredAt), d.receivedBy && `Recibió: ${d.receivedBy}`].filter(Boolean).join(' · ')
              : d.status === 'FALLIDA' ? '' : [formatDate(d.scheduledFor), d.windowStart && d.windowEnd && `entre ${d.windowStart} y ${d.windowEnd}`].filter(Boolean).join(', '),
          })),
        },
        { title: 'Avance del pedido', items: o.isHistorical ? [] : o.history.map((h) => ({ title: ORDER_LABEL[h.toStatus] ?? h.toStatus, detail: formatDateTime(h.createdAt) })) },
        { title: 'Pagos', items: o.payments.map((p) => ({ title: formatCOP(Number(p.amount)), detail: `${p.method} · ${formatDate(p.paidAt)}` })) },
      ].filter((s) => s.items.length),
    }
    return NextResponse.json(payload)
  } catch (e) {
    return serverError('Error consultando pedido del portal', e)
  }
}
