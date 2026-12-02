import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, reqText, serverError } from '@/lib/api'

export const dynamic = 'force-dynamic'

class CancelError extends Error {}

const schema = z.object({ reason: reqText('El motivo', 300, 3) })

/** Cancela un pedido no despachado y libera las reservas de stock (orders.cancel). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('orders.cancel')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const result = await prisma.$transaction(async (tx) => {
      const o = await tx.order.findUnique({
        where: { id },
        select: { id: true, number: true, status: true, isHistorical: true, quotationId: true, reservations: { where: { status: 'ACTIVA' }, select: { id: true, productId: true, quantity: true } } },
      })
      if (!o) throw new CancelError('El pedido no existe.')
      if (o.isHistorical) throw new CancelError('Los pedidos históricos no se pueden cancelar.')
      if (['DESPACHADO', 'ENTREGADO', 'CANCELADO', 'DEVUELTO'].includes(o.status)) throw new CancelError(`No se puede cancelar un pedido en estado ${o.status}.`)

      for (const r of o.reservations) {
        const p = await tx.product.update({ where: { id: r.productId }, data: { stockReserved: { decrement: r.quantity } }, select: { stockOnHand: true, stockReserved: true } })
        await tx.inventoryMovement.create({ data: { productId: r.productId, type: 'LIBERACION', quantity: r.quantity, onHandAfter: p.stockOnHand, reservedAfter: p.stockReserved, reason: `Liberación por cancelación de pedido ${o.number}`, orderId: o.id, userId: g.user.id, sourceFile: 'crm' } })
      }
      await tx.stockReservation.updateMany({ where: { orderId: o.id, status: 'ACTIVA' }, data: { status: 'LIBERADA', releasedAt: new Date() } })
      await tx.order.update({ where: { id: o.id }, data: { status: 'CANCELADO', cancelReason: d.reason } })
      await tx.orderStatusHistory.create({ data: { orderId: o.id, fromStatus: o.status as never, toStatus: 'CANCELADO', note: d.reason, userName: g.user.name } })
      if (o.quotationId) await tx.quotation.update({ where: { id: o.quotationId }, data: { status: 'ACEPTADA' } }).catch(() => {})
      return o
    })
    await audit(g.user, 'CANCELAR_PEDIDO', 'Order', result.id, { numero: result.number, motivo: d.reason })
    return NextResponse.json({ message: `Pedido ${result.number} cancelado y reservas liberadas.` })
  } catch (e) {
    if (e instanceof CancelError) return badRequest(e.message, 409)
    return serverError('Error cancelando pedido', e)
  }
}
