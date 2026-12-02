// Conversión de una cotización aceptada en pedido, compartida por "Convertir" y "Cerrar como ganada".
import type { Prisma } from '@prisma/client'
import { nextCode } from '@/lib/api'

export class QuoteFlowError extends Error {}

type Actor = { id: string; name: string }

/**
 * Crea el pedido CONFIRMADO, reserva el stock de cada línea (las existencias disponibles bajan de inmediato)
 * y deja la cotización CONVERTIDA. Debe ejecutarse dentro de una transacción.
 */
export async function convertQuotation(tx: Prisma.TransactionClient, quotationId: string, actor: Actor, fromStatus: 'ACEPTADA') {
  const q = await tx.quotation.findUnique({
    where: { id: quotationId },
    select: {
      id: true, number: true, customerId: true, channel: true, subtotal: true, discount: true, tax: true, total: true,
      order: { select: { number: true } },
      items: { select: { productId: true, description: true, quantity: true, unitPrice: true, discountPct: true, lineTotal: true } },
    },
  })
  if (!q) throw new QuoteFlowError('La cotización no existe.')
  if (q.order) throw new QuoteFlowError(`La cotización ya tiene el pedido ${q.order.number}.`)
  if (q.items.length === 0) throw new QuoteFlowError('La cotización no tiene líneas.')

  for (const it of q.items) {
    const p = await tx.product.findUnique({ where: { id: it.productId }, select: { sku: true, stockOnHand: true, stockReserved: true } })
    if (!p) throw new QuoteFlowError('Un producto de la cotización ya no existe.')
    const available = p.stockOnHand - p.stockReserved
    if (available < it.quantity) throw new QuoteFlowError(`Stock disponible insuficiente de ${p.sku}: ${available} disponible(s), se requieren ${it.quantity}.`)
  }
  const orderCodes = await tx.order.findMany({ select: { number: true } })
  const number = nextCode(orderCodes.map((o) => o.number), 'PED-', 4)
  const order = await tx.order.create({
    data: {
      number, date: new Date(), quotationId: q.id, customerId: q.customerId, status: 'CONFIRMADO', channel: q.channel,
      subtotal: q.subtotal, discount: q.discount, tax: q.tax, total: q.total, paymentStatus: 'PENDIENTE', createdById: actor.id, sourceFile: 'crm',
      items: { create: q.items.map((it) => ({ productId: it.productId, description: it.description, quantity: it.quantity, unitPrice: it.unitPrice, discountPct: it.discountPct, lineTotal: it.lineTotal })) },
      history: { create: { toStatus: 'CONFIRMADO', note: `Generado desde cotización ${q.number}`, userName: actor.name } },
    },
    select: { id: true, number: true, items: { select: { id: true, productId: true, quantity: true } } },
  })
  for (const it of order.items) {
    const p = await tx.product.update({ where: { id: it.productId }, data: { stockReserved: { increment: it.quantity } }, select: { stockOnHand: true, stockReserved: true } })
    if (p.stockReserved > p.stockOnHand) throw new QuoteFlowError('Otra venta tomó el stock al mismo tiempo. Intente de nuevo.')
    await tx.stockReservation.create({ data: { productId: it.productId, orderId: order.id, orderItemId: it.id, quantity: it.quantity, status: 'ACTIVA' } })
    await tx.inventoryMovement.create({ data: { productId: it.productId, type: 'RESERVA', quantity: it.quantity, onHandAfter: p.stockOnHand, reservedAfter: p.stockReserved, reason: `Reserva por pedido ${order.number}`, orderId: order.id, userId: actor.id, sourceFile: 'crm' } })
  }
  await tx.quotation.update({ where: { id: q.id }, data: { status: 'CONVERTIDA' } })
  await tx.quotationStatusHistory.create({ data: { quotationId: q.id, fromStatus, toStatus: 'CONVERTIDA', note: `Convertida en pedido ${order.number}`, userId: actor.id, userName: actor.name } })
  return { id: order.id, number: order.number }
}
