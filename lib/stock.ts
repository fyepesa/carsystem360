// Operaciones de inventario, compras y pagos seguras ante usuarios concurrentes.
//
// Regla general: el cambio de estado o de cantidad se hace con una sola sentencia UPDATE condicionada
// (o con un incremento atómico seguido de verificación). En PostgreSQL el UPDATE bloquea la fila hasta
// que termina la transacción, así que dos operaciones sobre el mismo pedido, orden de compra o producto
// se ejecutan una detrás de la otra: la segunda ve el resultado de la primera y se rechaza si ya no aplica.
// Si cualquier verificación falla se lanza FlowError y la transacción completa se revierte.
//
// Multibodega (fase C): las existencias viven en WarehouseStock (una fila por bodega y producto) y
// Product.stockOnHand / stockReserved guardan el total de todas las bodegas, actualizado en la misma
// transacción. Orden de bloqueo fijo para evitar interbloqueos: filas de WarehouseStock (ordenadas por
// bodega) y después la fila del producto; las operaciones de varias líneas recorren los productos
// ordenados por id. Toda salida, reserva o traslado se valida contra la bodega, no contra el total.
import { Prisma } from '@prisma/client'
import { weightedAverage } from '@/lib/costo-promedio'

export class FlowError extends Error {
  constructor(message: string, public status = 409) {
    super(message)
  }
}

type Tx = Prisma.TransactionClient
type Actor = { id: string; name: string }

/** Código de la bodega que se crea sola si no existe ninguna (migración de datos de una sola bodega). */
export const MAIN_WAREHOUSE_CODE = 'PRINCIPAL'

/** Id de la bodega principal; la crea si no existe (idempotente y seguro con usuarios concurrentes). */
export async function mainWarehouseId(tx: Tx): Promise<string> {
  const main = await tx.warehouse.findFirst({ where: { isMain: true }, select: { id: true }, orderBy: { createdAt: 'asc' } })
  if (main) return main.id
  await tx.$executeRaw`INSERT INTO "Warehouse" (id, code, name, "isMain", active, "createdAt", "updatedAt")
    VALUES (gen_random_uuid()::text, ${MAIN_WAREHOUSE_CODE}, 'Bodega principal', true, true, now(), now()) ON CONFLICT (code) DO NOTHING`
  const w = await tx.warehouse.findUniqueOrThrow({ where: { code: MAIN_WAREHOUSE_CODE }, select: { id: true } })
  return w.id
}

/** Bodega indicada (debe existir y estar activa) o, si no se indica, la principal. */
export async function resolveWarehouse(tx: Tx, id?: string | null): Promise<{ id: string; name: string }> {
  const wid = id || (await mainWarehouseId(tx))
  const w = await tx.warehouse.findUnique({ where: { id: wid }, select: { id: true, name: true, active: true } })
  if (!w) throw new FlowError('La bodega no existe.', 404)
  if (!w.active) throw new FlowError(`La bodega ${w.name} está inactiva.`)
  return { id: w.id, name: w.name }
}

/**
 * Productos creados antes de multibodega (o por cargas masivas) no tienen filas por bodega: sus existencias
 * se asignan a la bodega principal la primera vez que se mueven. Una sola sentencia; si dos transacciones
 * lo intentan a la vez, la restricción única deja pasar solo una.
 */
async function bootstrapProductStock(tx: Tx, productId: string) {
  const main = await mainWarehouseId(tx)
  await tx.$executeRaw`INSERT INTO "WarehouseStock" (id, "warehouseId", "productId", "onHand", reserved, "updatedAt")
    SELECT gen_random_uuid()::text, ${main}, p.id, p."stockOnHand", p."stockReserved", now() FROM "Product" p
    WHERE p.id = ${productId} AND NOT EXISTS (SELECT 1 FROM "WarehouseStock" w WHERE w."productId" = p.id)
    ON CONFLICT ("warehouseId", "productId") DO NOTHING`
}

export type StockChange = { warehouseId: string; onHand?: number; reserved?: number }
export type StockResult = {
  product: { sku: string; stockOnHand: number; stockReserved: number; cost: Prisma.Decimal | null }
  rows: Map<string, { onHand: number; reserved: number }>
}

async function warehouseName(tx: Tx, id: string) {
  return (await tx.warehouse.findUnique({ where: { id }, select: { name: true } }))?.name ?? 'la bodega'
}

/**
 * Aplica cambios de existencias y reservas a una o varias bodegas de un producto y actualiza el total del
 * producto. Cada fila se modifica con un UPDATE atómico (INSERT … ON CONFLICT DO UPDATE) y se valida con el
 * valor ya bloqueado: ninguna bodega puede quedar en negativo ni con más reservado que existencias.
 */
export async function applyStock(tx: Tx, productId: string, changes: StockChange[]): Promise<StockResult> {
  await bootstrapProductStock(tx, productId)
  const merged = new Map<string, { onHand: number; reserved: number }>()
  for (const c of changes) {
    const m = merged.get(c.warehouseId) ?? { onHand: 0, reserved: 0 }
    m.onHand += c.onHand ?? 0
    m.reserved += c.reserved ?? 0
    merged.set(c.warehouseId, m)
  }
  const ordered = [...merged.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const rows = new Map<string, { onHand: number; reserved: number }>()
  let netOnHand = 0
  let netReserved = 0
  for (const [warehouseId, d] of ordered) {
    const [row] = await tx.$queryRaw<{ onHand: number; reserved: number }[]>`
      INSERT INTO "WarehouseStock" (id, "warehouseId", "productId", "onHand", reserved, "updatedAt")
      VALUES (gen_random_uuid()::text, ${warehouseId}, ${productId}, ${d.onHand}, ${d.reserved}, now())
      ON CONFLICT ("warehouseId", "productId") DO UPDATE
        SET "onHand" = "WarehouseStock"."onHand" + EXCLUDED."onHand", reserved = "WarehouseStock".reserved + EXCLUDED.reserved, "updatedAt" = now()
      RETURNING "onHand", reserved`
    rows.set(warehouseId, row)
    netOnHand += d.onHand
    netReserved += d.reserved
    if (row.onHand < 0 || row.reserved < 0 || row.reserved > row.onHand) {
      const sku = (await tx.product.findUnique({ where: { id: productId }, select: { sku: true } }))?.sku ?? 'el producto'
      const wname = await warehouseName(tx, warehouseId)
      const availableBefore = row.onHand - d.onHand - (row.reserved - d.reserved)
      const needed = d.reserved - d.onHand
      if (row.reserved < 0) throw new FlowError(`Las reservas de ${sku} en ${wname} no cuadran. Revise las reservas del producto.`)
      if (needed > 0) throw new FlowError(`Stock disponible insuficiente de ${sku} en ${wname}: ${Math.max(0, availableBefore)} disponible(s), se requieren ${needed}.`)
      if (row.onHand < 0) throw new FlowError(`Stock insuficiente de ${sku} en ${wname}: ${row.onHand - d.onHand} en bodega, se requieren ${-d.onHand}.`)
      throw new FlowError(`El movimiento de ${sku} en ${wname} tomaría unidades reservadas por otros pedidos (reservadas: ${row.reserved}).`)
    }
  }
  const select = { sku: true, stockOnHand: true, stockReserved: true, cost: true } as const
  const product =
    netOnHand !== 0 || netReserved !== 0
      ? await tx.product.update({ where: { id: productId }, data: { stockOnHand: { increment: netOnHand }, stockReserved: { increment: netReserved } }, select })
      : await tx.product.findUniqueOrThrow({ where: { id: productId }, select })
  return { product, rows }
}

/**
 * Recalcula el costo promedio ponderado tras una entrada de `qty` unidades a `unitCost`. Debe llamarse
 * DESPUÉS de applyStock (la fila del producto ya está bloqueada y su stock ya incluye la entrada).
 */
export async function applyAverageCost(tx: Tx, productId: string, qty: number, unitCost: Prisma.Decimal | number | string, after: StockResult['product']) {
  const prevQty = after.stockOnHand - qty
  const avg = weightedAverage(prevQty, after.cost, qty, unitCost)
  if (after.cost == null || !avg.equals(after.cost)) await tx.product.update({ where: { id: productId }, data: { cost: avg } })
  return avg
}

const byProduct = <T extends { productId: string }>(a: T, b: T) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0)

/** Reserva unidades de un producto en una bodega solo si hay disponibles (existencias − reservado) en ella. */
export async function reserveStock(tx: Tx, productId: string, quantity: number, warehouseId?: string | null) {
  const wid = warehouseId || (await mainWarehouseId(tx))
  const r = await applyStock(tx, productId, [{ warehouseId: wid, reserved: quantity }])
  return { ...r.product, warehouseId: wid, warehouse: r.rows.get(wid)! }
}

/** Reserva las líneas de un pedido recién creado en su bodega y deja la trazabilidad (reserva + movimiento). */
export async function reserveOrderItems(
  tx: Tx,
  order: { id: string; number: string; items: { id: string; productId: string; quantity: number }[] },
  actor: Actor,
  warehouseId?: string | null,
) {
  const current = await tx.order.findUnique({ where: { id: order.id }, select: { warehouseId: true } })
  const wh = await resolveWarehouse(tx, warehouseId ?? current?.warehouseId)
  if (current?.warehouseId !== wh.id) await tx.order.update({ where: { id: order.id }, data: { warehouseId: wh.id } })
  for (const it of [...order.items].sort(byProduct)) {
    const p = await reserveStock(tx, it.productId, it.quantity, wh.id)
    await tx.stockReservation.create({ data: { productId: it.productId, orderId: order.id, orderItemId: it.id, warehouseId: wh.id, quantity: it.quantity, status: 'ACTIVA' } })
    await tx.inventoryMovement.create({
      data: { productId: it.productId, type: 'RESERVA', quantity: it.quantity, onHandAfter: p.stockOnHand, reservedAfter: p.stockReserved, warehouseId: wh.id, warehouseOnHandAfter: p.warehouse.onHand, reason: `Reserva por pedido ${order.number} en ${wh.name}`, orderId: order.id, userId: actor.id || null, sourceFile: 'crm' },
    })
  }
  return wh
}

const DISPATCHABLE = ['CONFIRMADO', 'PREPARACION'] as const

/**
 * Despacha un pedido: lo marca DESPACHADO (solo si sigue confirmado o en preparación), consume sus
 * reservas activas y descuenta el stock real de la bodega de despacho. Dos despachos simultáneos del
 * mismo pedido: solo uno pasa. Si se despacha desde otra bodega distinta a la que reservó, la reserva se
 * libera en la bodega original y la salida se valida contra lo disponible de la bodega de despacho.
 * El costo de venta de cada línea queda al costo promedio vigente en el momento de la salida.
 */
export async function dispatchOrder(tx: Tx, orderId: string, actor: Actor, warehouseId?: string | null) {
  const o = await tx.order.findUnique({ where: { id: orderId }, select: { id: true, number: true, status: true, isHistorical: true, warehouseId: true } })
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
  const main = await mainWarehouseId(tx)
  const wh = await resolveWarehouse(tx, warehouseId ?? o.warehouseId ?? main)
  if (o.warehouseId !== wh.id) await tx.order.update({ where: { id: o.id }, data: { warehouseId: wh.id } })

  const [items, reservations] = await Promise.all([
    tx.orderItem.findMany({ where: { orderId: o.id }, select: { id: true, productId: true, quantity: true } }),
    tx.stockReservation.findMany({ where: { orderId: o.id, status: 'ACTIVA' }, select: { productId: true, orderItemId: true, quantity: true, warehouseId: true } }),
  ])
  // Reservas de este pedido por línea (o por producto si la reserva no tiene línea), con su bodega.
  type Res = { warehouseId: string; quantity: number }
  const byItem = new Map<string, Res[]>()
  const byProd = new Map<string, Res[]>()
  for (const r of reservations) {
    const entry = { warehouseId: r.warehouseId ?? main, quantity: r.quantity }
    const map = r.orderItemId ? byItem : byProd
    const key = r.orderItemId ?? r.productId
    map.set(key, [...(map.get(key) ?? []), entry])
  }

  for (const it of [...items].sort(byProduct)) {
    let pending = it.quantity
    const releases: Res[] = []
    for (const pool of [byItem.get(it.id) ?? [], byProd.get(it.productId) ?? []]) {
      for (const r of pool) {
        if (pending <= 0) break
        const take = Math.min(r.quantity, pending)
        if (take <= 0) continue
        releases.push({ warehouseId: r.warehouseId, quantity: take })
        r.quantity -= take
        pending -= take
      }
    }
    const changes: StockChange[] = [{ warehouseId: wh.id, onHand: -it.quantity }, ...releases.map((r) => ({ warehouseId: r.warehouseId, reserved: -r.quantity }))]
    const { product: p, rows } = await applyStock(tx, it.productId, changes)
    await tx.inventoryMovement.create({
      data: {
        productId: it.productId, type: 'SALIDA', quantity: it.quantity, onHandAfter: p.stockOnHand, reservedAfter: p.stockReserved,
        warehouseId: wh.id, warehouseOnHandAfter: rows.get(wh.id)!.onHand, unitCost: p.cost, avgCostAfter: p.cost,
        reason: `Despacho de pedido ${o.number} desde ${wh.name}`, orderId: o.id, userId: actor.id || null, sourceFile: 'crm',
      },
    })
    await tx.orderItem.update({ where: { id: it.id }, data: { quantityDelivered: it.quantity, ...(p.cost != null ? { unitCost: p.cost } : {}) } })
  }
  await tx.stockReservation.updateMany({ where: { orderId: o.id, status: 'ACTIVA' }, data: { status: 'CONSUMIDA', releasedAt: new Date() } })
  await tx.orderStatusHistory.create({ data: { orderId: o.id, fromStatus: fromStatus as never, toStatus: 'DESPACHADO', note: `Despacho: salida de ${wh.name}`, userName: actor.name } })
  return { id: o.id, number: o.number, warehouse: wh.name }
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
  const main = await mainWarehouseId(tx)
  const reservations = await tx.stockReservation.findMany({ where: { orderId: o.id, status: 'ACTIVA' }, select: { productId: true, quantity: true, warehouseId: true } })
  for (const r of [...reservations].sort(byProduct)) {
    const wid = r.warehouseId ?? main
    const { product: p, rows } = await applyStock(tx, r.productId, [{ warehouseId: wid, reserved: -r.quantity }])
    await tx.inventoryMovement.create({
      data: { productId: r.productId, type: 'LIBERACION', quantity: r.quantity, onHandAfter: p.stockOnHand, reservedAfter: p.stockReserved, warehouseId: wid, warehouseOnHandAfter: rows.get(wid)!.onHand, reason: `Liberación por cancelación de pedido ${o.number}`, orderId: o.id, userId: actor.id || null, sourceFile: 'crm' },
    })
  }
  await tx.stockReservation.updateMany({ where: { orderId: o.id, status: 'ACTIVA' }, data: { status: 'LIBERADA', releasedAt: new Date() } })
  await tx.orderStatusHistory.create({ data: { orderId: o.id, fromStatus: o.status as never, toStatus: 'CANCELADO', note: reason, userName: actor.name } })
  if (o.quotationId) await tx.quotation.updateMany({ where: { id: o.quotationId }, data: { status: 'ACEPTADA' } })
  return { id: o.id, number: o.number }
}

/** Cantidad de una línea. `seen` = lo ya recibido o devuelto que veía quien envía: evita registrar dos veces lo mismo. */
export type LineQty = { id: string; quantity: number; seen: number }

function checkLine(line: LineQty, done: number, pending: number, sku: string) {
  if (line.seen !== done) throw new FlowError(`Otro usuario registró movimientos de ${sku}. Actualice la página y revise las cantidades.`)
  if (!Number.isInteger(line.quantity) || line.quantity < 0) throw new FlowError(`La cantidad de ${sku} debe ser un entero desde cero.`, 400)
  if (line.quantity > pending) throw new FlowError(`${sku}: solo quedan ${pending} unidad(es) por registrar.`)
}

/** Líneas indicadas por id; rechaza las que no pertenecen al documento o llegan repetidas. */
function linesById(lines: LineQty[], items: { id: string }[]) {
  const map = new Map(lines.map((l) => [l.id, l]))
  if (map.size !== lines.length || lines.some((l) => !items.some((i) => i.id === l.id))) throw new FlowError('Las líneas no corresponden al documento.', 400)
  return map
}

/**
 * Recibe una orden de compra en una bodega y recalcula el costo promedio ponderado con el costo de la orden.
 * Sin `lines` ingresa todo lo pendiente. Con `lines` ingresa solo lo que llegó: la orden sigue abierta por el resto,
 * salvo que se cierre con lo recibido (`close`). Dos usuarios a la vez no ingresan la mercancía dos veces.
 */
export async function receivePurchaseOrder(tx: Tx, purchaseOrderId: string, actor: Actor, warehouseId?: string | null, opts: { lines?: LineQty[]; close?: boolean } = {}) {
  const po = await tx.purchaseOrder.findUnique({ where: { id: purchaseOrderId }, select: { id: true, number: true, status: true, warehouseId: true } })
  if (!po) throw new FlowError('La orden de compra no existe.', 404)
  // Bloquea la orden abierta hasta el fin de la transacción: otra recepción espera y lee lo ya recibido.
  const claimed = await tx.purchaseOrder.updateMany({ where: { id: po.id, status: { in: ['BORRADOR', 'ENVIADA'] } }, data: { updatedAt: new Date() } })
  if (claimed.count === 0) {
    const now = await tx.purchaseOrder.findUnique({ where: { id: po.id }, select: { status: true } })
    throw new FlowError(`No se puede recibir una orden en estado ${now?.status ?? po.status}.`)
  }
  const wh = await resolveWarehouse(tx, warehouseId ?? po.warehouseId)
  if (po.warehouseId !== wh.id) await tx.purchaseOrder.update({ where: { id: po.id }, data: { warehouseId: wh.id } })
  const items = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: po.id }, select: { id: true, productId: true, quantity: true, quantityReceived: true, unitCost: true, product: { select: { sku: true } } } })
  const asked = opts.lines ? linesById(opts.lines, items) : null
  let units = 0
  let missing = 0
  let before = 0
  for (const it of [...items].sort(byProduct)) {
    const pending = Math.max(0, it.quantity - it.quantityReceived)
    before += it.quantityReceived
    const line = asked?.get(it.id)
    if (line) checkLine(line, it.quantityReceived, pending, it.product.sku)
    const qty = asked ? (line?.quantity ?? 0) : pending
    missing += pending - qty
    if (qty <= 0) continue
    const { product: p, rows } = await applyStock(tx, it.productId, [{ warehouseId: wh.id, onHand: qty }])
    const avg = await applyAverageCost(tx, it.productId, qty, it.unitCost, p)
    await tx.inventoryMovement.create({
      data: {
        productId: it.productId, type: 'ENTRADA', quantity: qty, onHandAfter: p.stockOnHand, reservedAfter: p.stockReserved,
        warehouseId: wh.id, warehouseOnHandAfter: rows.get(wh.id)!.onHand, unitCost: it.unitCost, avgCostAfter: avg,
        reason: `Recepción de orden de compra ${po.number} en ${wh.name}`, documentRef: po.number, purchaseOrderId: po.id, userId: actor.id || null, sourceFile: 'crm',
      },
    })
    await tx.purchaseOrderItem.update({ where: { id: it.id }, data: { quantityReceived: { increment: qty } } })
    units += qty
  }
  if (asked && units === 0 && !opts.close) throw new FlowError('Indique al menos una unidad recibida.', 400)
  if (opts.close && before + units === 0) throw new FlowError('No se ha recibido nada de esta orden. Cancélela en lugar de cerrarla.')
  const closed = missing === 0 || opts.close === true
  if (closed) await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: 'RECIBIDA', receivedAt: new Date() } })
  return { id: po.id, number: po.number, units, missing, closed, warehouse: wh.name }
}

const RETURNABLE = ['DESPACHADO', 'ENTREGADO', 'PARCIAL'] as const

/**
 * Registra la devolución física de un pedido despachado. Lo que está en buen estado vuelve a la bodega al costo con
 * que salió; lo averiado queda registrado en el pedido, sin sumar existencias. Cuando regresa todo, el pedido queda
 * DEVUELTO y sus entregas abiertas se cierran. No cambia pagos ni factura: eso lo hace la nota crédito.
 */
export async function returnOrder(tx: Tx, orderId: string, input: { lines: LineQty[]; reason: string; damaged: boolean; warehouseId?: string | null }, actor: Actor) {
  const o = await tx.order.findUnique({ where: { id: orderId }, select: { id: true, number: true, isHistorical: true, warehouseId: true } })
  if (!o) throw new FlowError('El pedido no existe.', 404)
  const claimed = await tx.order.updateMany({ where: { id: o.id, isHistorical: false, status: { in: [...RETURNABLE] } }, data: { updatedAt: new Date() } })
  if (claimed.count === 0) throw new FlowError('Solo se registran devoluciones de pedidos despachados o entregados.')
  const { status } = await tx.order.findUniqueOrThrow({ where: { id: o.id }, select: { status: true } })
  const wh = await resolveWarehouse(tx, input.warehouseId ?? o.warehouseId)
  const items = await tx.orderItem.findMany({ where: { orderId: o.id }, select: { id: true, productId: true, quantity: true, quantityReturned: true, unitCost: true, product: { select: { sku: true } } } })
  const asked = linesById(input.lines, items)
  const detail: string[] = []
  let units = 0
  let left = 0
  for (const it of [...items].sort(byProduct)) {
    const pending = Math.max(0, it.quantity - it.quantityReturned)
    const line = asked.get(it.id)
    if (line) checkLine(line, it.quantityReturned, pending, it.product.sku)
    const qty = line?.quantity ?? 0
    left += pending - qty
    if (qty === 0) continue
    if (!input.damaged) await adjustStock(tx, { productId: it.productId, warehouseId: wh.id, delta: qty, type: 'DEVOLUCION', reason: `Devolución del pedido ${o.number}: ${input.reason}`, documentRef: o.number, orderId: o.id, unitCost: it.unitCost }, actor)
    await tx.orderItem.update({ where: { id: it.id }, data: { quantityReturned: { increment: qty } } })
    detail.push(`${qty} × ${it.product.sku}`)
    units += qty
  }
  if (units === 0) throw new FlowError('Indique al menos una unidad devuelta.', 400)
  const full = left === 0
  if (full) {
    await tx.order.update({ where: { id: o.id }, data: { status: 'DEVUELTO' } })
    await tx.delivery.updateMany({ where: { orderId: o.id, status: { in: ['PROGRAMADA', 'EN_RUTA'] } }, data: { status: 'FALLIDA', incident: 'El pedido regresó a bodega.' } })
  }
  const note = `Devolución${input.damaged ? ' de producto averiado (no suma al stock)' : ` a ${wh.name}`}: ${detail.join(', ')}. ${input.reason}`
  await tx.orderStatusHistory.create({ data: { orderId: o.id, fromStatus: status, toStatus: full ? 'DEVUELTO' : status, note, userName: actor.name } })
  return { id: o.id, number: o.number, units, full, warehouse: wh.name }
}

export type AdjustInput = {
  productId: string
  warehouseId?: string | null
  /** Positivo = entra; negativo = sale. */
  delta: number
  type: 'ENTRADA' | 'SALIDA' | 'DEVOLUCION' | 'AJUSTE_POSITIVO' | 'AJUSTE_NEGATIVO' | 'SALDO_INICIAL'
  reason: string
  documentRef?: string | null
  /** Costo de la entrada; si se indica en una entrada, recalcula el promedio. Sin él entra al promedio vigente. */
  unitCost?: Prisma.Decimal | number | string | null
  orderId?: string | null
}

/** Movimiento manual o de ajuste sobre una bodega (entradas, salidas, devoluciones, ajustes de conteo). */
export async function adjustStock(tx: Tx, input: AdjustInput, actor: Actor | null) {
  if (!Number.isInteger(input.delta) || input.delta === 0) throw new FlowError('La cantidad debe ser un entero distinto de cero.', 400)
  const wh = await resolveWarehouse(tx, input.warehouseId)
  const { product: p, rows } = await applyStock(tx, input.productId, [{ warehouseId: wh.id, onHand: input.delta }])
  let avg = p.cost
  if (input.delta > 0 && input.unitCost != null) avg = await applyAverageCost(tx, input.productId, input.delta, input.unitCost, p)
  const movement = await tx.inventoryMovement.create({
    data: {
      productId: input.productId, type: input.type, quantity: Math.abs(input.delta), onHandAfter: p.stockOnHand, reservedAfter: p.stockReserved,
      warehouseId: wh.id, warehouseOnHandAfter: rows.get(wh.id)!.onHand, unitCost: input.unitCost != null && input.delta > 0 ? input.unitCost : p.cost, avgCostAfter: avg,
      reason: input.reason, documentRef: input.documentRef ?? null, orderId: input.orderId ?? null, userId: actor?.id || null, sourceFile: 'crm',
    },
    select: { id: true },
  })
  return { movementId: movement.id, sku: p.sku, onHand: p.stockOnHand, warehouseOnHand: rows.get(wh.id)!.onHand, warehouse: wh.name, avgCost: avg }
}

/**
 * Traslada unidades disponibles entre dos bodegas. Sale de origen (sin tocar lo reservado por pedidos) y
 * entra a destino en la misma transacción; el total del producto y su costo promedio no cambian.
 */
export async function transferStock(
  tx: Tx,
  input: { number: string; fromWarehouseId: string; toWarehouseId: string; notes?: string | null; items: { productId: string; quantity: number }[] },
  actor: Actor,
) {
  if (input.fromWarehouseId === input.toWarehouseId) throw new FlowError('La bodega de origen y la de destino deben ser distintas.', 400)
  const from = await resolveWarehouse(tx, input.fromWarehouseId)
  const to = await resolveWarehouse(tx, input.toWarehouseId)
  const qty = new Map<string, number>()
  for (const i of input.items) {
    if (!Number.isInteger(i.quantity) || i.quantity <= 0) throw new FlowError('Las cantidades deben ser enteros mayores que cero.', 400)
    qty.set(i.productId, (qty.get(i.productId) ?? 0) + i.quantity)
  }
  if (qty.size === 0) throw new FlowError('Agregue al menos un producto.', 400)
  const transfer = await tx.stockTransfer.create({
    data: {
      number: input.number, fromWarehouseId: from.id, toWarehouseId: to.id, status: 'COMPLETADO', notes: input.notes ?? null, userId: actor.id || null, userName: actor.name,
      items: { create: [...qty.entries()].map(([productId, quantity]) => ({ productId, quantity })) },
    },
    select: { id: true, number: true },
  })
  let units = 0
  for (const [productId, quantity] of [...qty.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const { product: p, rows } = await applyStock(tx, productId, [{ warehouseId: from.id, onHand: -quantity }, { warehouseId: to.id, onHand: quantity }])
    const common = { productId, quantity, onHandAfter: p.stockOnHand, reservedAfter: p.stockReserved, unitCost: p.cost, avgCostAfter: p.cost, documentRef: transfer.number, transferId: transfer.id, userId: actor.id || null, sourceFile: 'crm' }
    await tx.inventoryMovement.createMany({
      data: [
        { ...common, type: 'TRASLADO_SALIDA', warehouseId: from.id, warehouseOnHandAfter: rows.get(from.id)!.onHand, reason: `Traslado ${transfer.number} hacia ${to.name}` },
        { ...common, type: 'TRASLADO_ENTRADA', warehouseId: to.id, warehouseOnHandAfter: rows.get(to.id)!.onHand, reason: `Traslado ${transfer.number} desde ${from.name}` },
      ],
    })
    units += quantity
  }
  return { id: transfer.id, number: transfer.number, units, from: from.name, to: to.name }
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
