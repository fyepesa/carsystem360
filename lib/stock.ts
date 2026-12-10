// Operaciones de inventario, compras y pagos seguras ante usuarios concurrentes.
//
// Regla general: el cambio de estado o de cantidad se hace con una sola sentencia UPDATE condicionada
// (o con un incremento atómico seguido de verificación). En PostgreSQL el UPDATE bloquea la fila hasta
// que termina la transacción, así que dos operaciones sobre el mismo pedido, orden de compra o producto
// se ejecutan una detrás de la otra: la segunda ve el resultado de la primera y se rechaza si ya no aplica.
// Si cualquier verificación falla se lanza FlowError y la transacción completa se revierte.
import { Prisma } from '@prisma/client'

export class FlowError extends Error {
  constructor(message: string, public status = 409) {
    super(message)
  }
}

type Tx = Prisma.TransactionClient
type Actor = { id: string; name: string }

/** Reserva unidades de un producto solo si hay disponibles (existencias − reservado) en ese mismo instante. */
export async function reserveStock(tx: Tx, productId: string, quantity: number) {
  const p = await tx.product.update({
    where: { id: productId },
    data: { stockReserved: { increment: quantity } },
    select: { sku: true, stockOnHand: true, stockReserved: true },
  })
  if (p.stockReserved > p.stockOnHand) {
    const available = Math.max(0, p.stockOnHand - (p.stockReserved - quantity))
    throw new FlowError(`Stock disponible insuficiente de ${p.sku}: ${available} disponible(s), se requieren ${quantity}.`)
  }
  return p
}

/** Reserva las líneas de un pedido recién creado y deja la trazabilidad (reserva + movimiento). */
export async function reserveOrderItems(
  tx: Tx,
  order: { id: string; number: string; items: { id: string; productId: string; quantity: number }[] },
  actor: Actor,
) {
  for (const it of order.items) {
    const p = await reserveStock(tx, it.productId, it.quantity)
    await tx.stockReservation.create({ data: { productId: it.productId, orderId: order.id, orderItemId: it.id, quantity: it.quantity, status: 'ACTIVA' } })
    await tx.inventoryMovement.create({
      data: { productId: it.productId, type: 'RESERVA', quantity: it.quantity, onHandAfter: p.stockOnHand, reservedAfter: p.stockReserved, reason: `Reserva por pedido ${order.number}`, orderId: order.id, userId: actor.id, sourceFile: 'crm' },
    })
  }
}

const DISPATCHABLE = ['CONFIRMADO', 'PREPARACION'] as const

/**
 * Despacha un pedido: lo marca DESPACHADO (solo si sigue confirmado o en preparación), consume sus
 * reservas activas y descuenta el stock real. Dos despachos simultáneos del mismo pedido: solo uno pasa.
 */
export async function dispatchOrder(tx: Tx, orderId: string, actor: Actor) {
  const o = await tx.order.findUnique({ where: { id: orderId }, select: { id: true, number: true, status: true, isHistorical: true } })
  if (!o) throw new FlowError('El pedido no existe.', 404)
  if (o.isHistorical) throw new FlowError('Los pedidos históricos no se despachan.')

  // Toma el pedido: si otro usuario ya lo despachó o canceló, aquí no se actualiza nada.
  const claimed = await tx.order.updateMany({ where: { id: o.id, isHistorical: false, status: { in: [...DISPATCHABLE] } }, data: { status: 'DESPACHADO' } })
  if (claimed.count === 0) {
    const now = await tx.order.findUnique({ where: { id: o.id }, select: { status: true } })
    throw new FlowError(`Solo se despachan pedidos confirmados o en preparación (estado actual: ${now?.status ?? o.status}).`)
  }
  // Estado previo para el historial (entre la lectura y la toma solo pudo moverse entre confirmado y preparación).
  const fromStatus = DISPATCHABLE.includes(o.status as (typeof DISPATCHABLE)[number]) ? o.status : 'CONFIRMADO'

  const [items, reservations] = await Promise.all([
    tx.orderItem.findMany({ where: { orderId: o.id }, select: { id: true, productId: true, quantity: true } }),
    tx.stockReservation.findMany({ where: { orderId: o.id, status: 'ACTIVA' }, select: { productId: true, orderItemId: true, quantity: true } }),
  ])
  // Unidades reservadas por este pedido, por línea (o por producto si la reserva no tiene línea).
  const reservedByItem = new Map<string, number>()
  const reservedByProduct = new Map<string, number>()
  for (const r of reservations) {
    if (r.orderItemId) reservedByItem.set(r.orderItemId, (reservedByItem.get(r.orderItemId) ?? 0) + r.quantity)
    else reservedByProduct.set(r.productId, (reservedByProduct.get(r.productId) ?? 0) + r.quantity)
  }

  for (const it of items) {
    let release = reservedByItem.get(it.id) ?? 0
    const loose = reservedByProduct.get(it.productId) ?? 0
    if (release < it.quantity && loose > 0) {
      const take = Math.min(loose, it.quantity - release)
      release += take
      reservedByProduct.set(it.productId, loose - take)
    }
    release = Math.min(release, it.quantity)
    const p = await tx.product.update({
      where: { id: it.productId },
      data: { stockOnHand: { decrement: it.quantity }, stockReserved: { decrement: release } },
      select: { sku: true, stockOnHand: true, stockReserved: true },
    })
    if (p.stockOnHand < 0) throw new FlowError(`Stock insuficiente de ${p.sku} para despachar (${p.stockOnHand + it.quantity} en bodega).`)
    if (p.stockReserved < 0 || p.stockReserved > p.stockOnHand) {
      throw new FlowError(`El despacho de ${p.sku} tomaría unidades reservadas por otros pedidos. Revise las reservas del producto.`)
    }
    await tx.inventoryMovement.create({
      data: { productId: it.productId, type: 'SALIDA', quantity: it.quantity, onHandAfter: p.stockOnHand, reservedAfter: p.stockReserved, reason: `Despacho de pedido ${o.number}`, orderId: o.id, userId: actor.id, sourceFile: 'crm' },
    })
    await tx.orderItem.update({ where: { id: it.id }, data: { quantityDelivered: it.quantity } })
  }
  await tx.stockReservation.updateMany({ where: { orderId: o.id, status: 'ACTIVA' }, data: { status: 'CONSUMIDA', releasedAt: new Date() } })
  await tx.orderStatusHistory.create({ data: { orderId: o.id, fromStatus: fromStatus as never, toStatus: 'DESPACHADO', note: 'Despacho: salida de bodega', userName: actor.name } })
  return { id: o.id, number: o.number }
}

const NOT_CANCELLABLE = ['DESPACHADO', 'ENTREGADO', 'CANCELADO', 'DEVUELTO'] as const

/** Cancela un pedido no despachado y libera sus reservas. Si choca con un despacho, gana el que llegue primero. */
export async function cancelOrder(tx: Tx, orderId: string, reason: string, actor: Actor) {
  const o = await tx.order.findUnique({ where: { id: orderId }, select: { id: true, number: true, status: true, isHistorical: true, quotationId: true } })
  if (!o) throw new FlowError('El pedido no existe.', 404)
  if (o.isHistorical) throw new FlowError('Los pedidos históricos no se pueden cancelar.')
  const claimed = await tx.order.updateMany({
    where: { id: o.id, isHistorical: false, status: { notIn: [...NOT_CANCELLABLE] } },
    data: { status: 'CANCELADO', cancelReason: reason },
  })
  if (claimed.count === 0) {
    const now = await tx.order.findUnique({ where: { id: o.id }, select: { status: true } })
    throw new FlowError(`No se puede cancelar un pedido en estado ${now?.status ?? o.status}.`)
  }
  const reservations = await tx.stockReservation.findMany({ where: { orderId: o.id, status: 'ACTIVA' }, select: { productId: true, quantity: true } })
  for (const r of reservations) {
    const p = await tx.product.update({ where: { id: r.productId }, data: { stockReserved: { decrement: r.quantity } }, select: { stockOnHand: true, stockReserved: true } })
    await tx.inventoryMovement.create({
      data: { productId: r.productId, type: 'LIBERACION', quantity: r.quantity, onHandAfter: p.stockOnHand, reservedAfter: p.stockReserved, reason: `Liberación por cancelación de pedido ${o.number}`, orderId: o.id, userId: actor.id, sourceFile: 'crm' },
    })
  }
  await tx.stockReservation.updateMany({ where: { orderId: o.id, status: 'ACTIVA' }, data: { status: 'LIBERADA', releasedAt: new Date() } })
  await tx.orderStatusHistory.create({ data: { orderId: o.id, fromStatus: o.status as never, toStatus: 'CANCELADO', note: reason, userName: actor.name } })
  if (o.quotationId) await tx.quotation.updateMany({ where: { id: o.quotationId }, data: { status: 'ACEPTADA' } })
  return { id: o.id, number: o.number }
}

/**
 * Recibe una orden de compra: la marca RECIBIDA solo si estaba en borrador o enviada, y luego ingresa lo
 * pendiente de cada línea. Un doble clic o dos usuarios a la vez no ingresan la mercancía dos veces.
 */
export async function receivePurchaseOrder(tx: Tx, purchaseOrderId: string, actor: Actor) {
  const po = await tx.purchaseOrder.findUnique({ where: { id: purchaseOrderId }, select: { id: true, number: true, status: true } })
  if (!po) throw new FlowError('La orden de compra no existe.', 404)
  const claimed = await tx.purchaseOrder.updateMany({ where: { id: po.id, status: { in: ['BORRADOR', 'ENVIADA'] } }, data: { status: 'RECIBIDA', receivedAt: new Date() } })
  if (claimed.count === 0) {
    const now = await tx.purchaseOrder.findUnique({ where: { id: po.id }, select: { status: true } })
    throw new FlowError(`No se puede recibir una orden en estado ${now?.status ?? po.status}.`)
  }
  const items = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: po.id }, select: { id: true, productId: true, quantity: true, quantityReceived: true } })
  let units = 0
  for (const it of items) {
    const pending = it.quantity - it.quantityReceived
    if (pending <= 0) continue
    const p = await tx.product.update({ where: { id: it.productId }, data: { stockOnHand: { increment: pending } }, select: { stockOnHand: true, stockReserved: true } })
    await tx.inventoryMovement.create({
      data: { productId: it.productId, type: 'ENTRADA', quantity: pending, onHandAfter: p.stockOnHand, reservedAfter: p.stockReserved, reason: `Recepción de orden de compra ${po.number}`, documentRef: po.number, purchaseOrderId: po.id, userId: actor.id, sourceFile: 'crm' },
    })
    await tx.purchaseOrderItem.update({ where: { id: it.id }, data: { quantityReceived: it.quantity } })
    units += pending
  }
  return { id: po.id, number: po.number, units }
}

/** Tolerancia de redondeo (en pesos) para dar un pedido por pagado. */
const TOLERANCE = new Prisma.Decimal('0.5')

export function toMoney(amount: number | string): Prisma.Decimal {
  return new Prisma.Decimal(amount).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
}

export function paymentStatusFor(paid: Prisma.Decimal, total: Prisma.Decimal): 'PAGADO' | 'PARCIAL' | 'PENDIENTE' {
  if (paid.gte(total.minus(TOLERANCE))) return 'PAGADO'
  return paid.gt(0) ? 'PARCIAL' : 'PENDIENTE'
}

/**
 * Registra un pago: suma el monto al pedido de forma atómica (paidAmount = paidAmount + monto), verifica el
 * saldo con el valor ya bloqueado y guarda el pago. Todo o nada: si algo falla no queda pago ni saldo a medias.
 */
export async function registerPayment(
  tx: Tx,
  orderId: string,
  input: { amount: Prisma.Decimal; method: string; reference?: string | null },
  actor: Actor,
) {
  const o = await tx.order.update({
    where: { id: orderId },
    data: { paidAmount: { increment: input.amount } },
    select: { id: true, number: true, total: true, paidAmount: true, status: true, isHistorical: true },
  }).catch((e: unknown) => {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') throw new FlowError('El pedido no existe.', 404)
    throw e
  })
  if (o.isHistorical) throw new FlowError('Los pedidos históricos ya están liquidados.')
  if (o.status === 'CANCELADO') throw new FlowError('No se pueden registrar pagos de un pedido cancelado.')
  const total = new Prisma.Decimal(o.total)
  const paid = new Prisma.Decimal(o.paidAmount)
  if (paid.gt(total.plus(TOLERANCE))) {
    const balance = total.minus(paid.minus(input.amount))
    throw new FlowError(`El pago excede el saldo pendiente (${balance.toFixed(2)}).`)
  }
  const paymentStatus = paymentStatusFor(paid, total)
  await tx.order.update({ where: { id: o.id }, data: { paymentStatus } })
  await tx.payment.create({ data: { orderId: o.id, amount: input.amount, method: input.method, reference: input.reference ?? null, userName: actor.name } })
  return { id: o.id, number: o.number, paid, paymentStatus }
}
