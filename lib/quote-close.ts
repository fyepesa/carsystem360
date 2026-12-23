// Conversión de una cotización aceptada en pedido, compartida por "Convertir" y "Cerrar como ganada".
import type { Prisma } from '@prisma/client'
import { nextSerial } from '@/lib/consecutivos'
import { FlowError, reserveOrderItems } from '@/lib/stock'
import { checkCredit } from '@/lib/credito'

export class QuoteFlowError extends Error {}

type Actor = { id: string; name: string }

/**
 * Crea el pedido CONFIRMADO, reserva el stock de cada línea (las existencias disponibles bajan de inmediato)
 * y deja la cotización CONVERTIDA. Debe ejecutarse dentro de una transacción.
 */
export async function convertQuotation(tx: Prisma.TransactionClient, quotationId: string, actor: Actor, fromStatus: 'ACEPTADA', opts: { confirmarCredito?: boolean; warehouseId?: string | null } = {}) {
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
  // Toma la cotización: si otro usuario la convirtió al mismo tiempo, aquí no se actualiza nada.
  const claimed = await tx.quotation.updateMany({ where: { id: q.id, status: fromStatus }, data: { status: 'CONVERTIDA' } })
  if (claimed.count === 0) throw new QuoteFlowError('La cotización ya no está aceptada (otro usuario pudo convertirla). Actualice la página.')

  const costs = new Map<string, Prisma.Decimal | null>()
  for (const it of q.items) {
    const p = await tx.product.findUnique({ where: { id: it.productId }, select: { sku: true, stockOnHand: true, stockReserved: true, cost: true } })
    if (!p) throw new QuoteFlowError('Un producto de la cotización ya no existe.')
    costs.set(it.productId, p.cost)
    const available = p.stockOnHand - p.stockReserved
    if (available < it.quantity) throw new QuoteFlowError(`Stock disponible insuficiente de ${p.sku}: ${available} disponible(s), se requieren ${it.quantity}.`)
  }
  // Aviso de crédito (CreditWarning revierte la transacción; el diálogo pide confirmar y reenvía).
  const credit = await checkCredit(tx, q.customerId, Number(q.total), opts.confirmarCredito === true)
  const number = await nextSerial(tx, 'pedido')
  const order = await tx.order.create({
    data: {
      number, date: new Date(), quotationId: q.id, customerId: q.customerId, status: 'CONFIRMADO', channel: q.channel,
      subtotal: q.subtotal, discount: q.discount, tax: q.tax, total: q.total, paymentStatus: 'PENDIENTE', createdById: actor.id, sourceFile: 'crm',
      items: { create: q.items.map((it) => ({ productId: it.productId, description: it.description, quantity: it.quantity, unitPrice: it.unitPrice, discountPct: it.discountPct, lineTotal: it.lineTotal, unitCost: costs.get(it.productId) ?? null })) },
      history: { create: { toStatus: 'CONFIRMADO', note: `Generado desde cotización ${q.number}`, userName: actor.name } },
    },
    select: { id: true, number: true, items: { select: { id: true, productId: true, quantity: true } } },
  })
  try {
    await reserveOrderItems(tx, order, actor, opts.warehouseId)
  } catch (e) {
    if (e instanceof FlowError) throw new QuoteFlowError(e.message)
    throw e
  }
  await tx.quotationStatusHistory.create({ data: { quotationId: q.id, fromStatus, toStatus: 'CONVERTIDA', note: `Convertida en pedido ${order.number}`, userId: actor.id, userName: actor.name } })
  return { id: order.id, number: order.number, productIds: order.items.map((i) => i.productId), units: order.items.reduce((s, i) => s + i.quantity, 0), credit }
}
