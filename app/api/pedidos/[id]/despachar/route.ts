import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, serverError } from '@/lib/api'

export const dynamic = 'force-dynamic'

class StockError extends Error {}

/** Despacha un pedido: consume las reservas y descuenta el stock real (orders.prepare). */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('orders.prepare')
  if (!g.ok) return g.response
  const { id } = await params

  try {
    const result = await prisma.$transaction(async (tx) => {
      const o = await tx.order.findUnique({
        where: { id },
        select: { id: true, number: true, status: true, isHistorical: true, items: { select: { productId: true, quantity: true } }, reservations: { where: { status: 'ACTIVA' }, select: { id: true, productId: true, quantity: true } } },
      })
      if (!o) throw new StockError('El pedido no existe.')
      if (o.isHistorical) throw new StockError('Los pedidos históricos no se despachan.')
      if (!['CONFIRMADO', 'PREPARACION'].includes(o.status)) throw new StockError(`Solo se despachan pedidos confirmados o en preparación (estado actual: ${o.status}).`)

      // Descontar stock por cada línea y consumir la reserva asociada.
      for (const it of o.items) {
        const p = await tx.product.findUnique({ where: { id: it.productId }, select: { sku: true, stockOnHand: true, stockReserved: true } })
        if (!p) throw new StockError('Un producto del pedido ya no existe.')
        if (p.stockOnHand < it.quantity) throw new StockError(`Stock insuficiente de ${p.sku} para despachar (${p.stockOnHand} disponible).`)
        const dec = Math.min(it.quantity, p.stockReserved)
        const updated = await tx.product.update({ where: { id: it.productId }, data: { stockOnHand: { decrement: it.quantity }, stockReserved: { decrement: dec } }, select: { stockOnHand: true, stockReserved: true } })
        await tx.inventoryMovement.create({ data: { productId: it.productId, type: 'SALIDA', quantity: it.quantity, onHandAfter: updated.stockOnHand, reservedAfter: updated.stockReserved, reason: `Despacho de pedido ${o.number}`, orderId: o.id, userId: g.user.id, sourceFile: 'crm' } })
        await tx.orderItem.updateMany({ where: { orderId: o.id, productId: it.productId }, data: { quantityDelivered: it.quantity } })
      }
      await tx.stockReservation.updateMany({ where: { orderId: o.id, status: 'ACTIVA' }, data: { status: 'CONSUMIDA', releasedAt: new Date() } })
      await tx.order.update({ where: { id: o.id }, data: { status: 'DESPACHADO' } })
      await tx.orderStatusHistory.create({ data: { orderId: o.id, fromStatus: o.status as never, toStatus: 'DESPACHADO', note: 'Despacho: salida de bodega', userName: g.user.name } })
      return o
    })
    await audit(g.user, 'DESPACHAR_PEDIDO', 'Order', result.id, { numero: result.number })
    return NextResponse.json({ message: `Pedido ${result.number} despachado. Stock descontado de bodega.` })
  } catch (e) {
    if (e instanceof StockError) return badRequest(e.message, 409)
    return serverError('Error despachando pedido', e)
  }
}
