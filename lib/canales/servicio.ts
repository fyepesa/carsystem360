// Operación de los canales de venta: recepción de webhooks, creación de pedidos, vínculo de productos,
// publicación de stock y precios, conciliación de pedidos y aviso de despacho a la tienda.
import { Prisma, type SalesChannel } from '@prisma/client'
import { prisma } from '@/lib/db'
import { notifyNewOrder } from '@/lib/avisos-internos'
import { nextSerial } from '@/lib/consecutivos'
import { FlowError, cancelOrder, mainWarehouseId, registerPayment, reserveOrderItems } from '@/lib/stock'
import { decrypt, encrypt } from '@/lib/canales/cifrado'
import {
  ChannelApiError, shopifyClientToken, shopifyConnector, wooConnector,
  type AnyCredentials, type Connector, type ShopifyCredentials, type WooCredentials,
} from '@/lib/canales/conectores'
import {
  decideAction, isPlatform, netLine, parseOrder, platformLabel, publishedQty, shortError, validateOrder, verifyHmacBase64, webhookMeta,
  type ChannelOrder, type Platform,
} from '@/lib/canales/reglas'

type Tx = Prisma.TransactionClient

export class ChannelError extends Error {}

export function readCredentials(ch: Pick<SalesChannel, 'credentials'>): AnyCredentials | null {
  if (!ch.credentials) return null
  return JSON.parse(decrypt(ch.credentials)) as AnyCredentials
}

/** Dirección de avisos del canal. `base` = publicBase() (incluye /e/<slug> en las empresas que no son la principal). */
export function webhookUrl(channelId: string, base?: string): string {
  const b = base || process.env.NEXTAUTH_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://localhost:3000')
  return `${b.replace(/\/+$/, '')}/api/publico/canales/${channelId}/webhook`
}

/** Conector de la plataforma con las credenciales descifradas. El token temporal de Shopify se renueva y se guarda cifrado. */
export function connectorFor(ch: SalesChannel): Connector {
  if (!isPlatform(ch.platform)) throw new ChannelError(`Plataforma no soportada: ${ch.platform}.`)
  const cred = readCredentials(ch)
  if (!cred) throw new ChannelError('El canal no tiene credenciales guardadas.')
  if (ch.platform === 'WOOCOMMERCE') return wooConnector(ch.storeUrl, cred as WooCredentials)
  const s = cred as ShopifyCredentials
  let cached: string | null = null
  return shopifyConnector(ch.storeUrl, async () => {
    if (s.accessToken) return s.accessToken
    if (cached) return cached
    if (ch.accessToken && ch.tokenExpiresAt && ch.tokenExpiresAt > new Date()) {
      cached = decrypt(ch.accessToken)
      return cached
    }
    if (!s.clientId || !s.clientSecret) throw new ChannelError('Faltan el Client ID y el Client secret de la app de Shopify.')
    const t = await shopifyClientToken(ch.storeUrl, s.clientId, s.clientSecret)
    await prisma.salesChannel.update({ where: { id: ch.id }, data: { accessToken: encrypt(t.token), tokenExpiresAt: t.expiresAt } })
    cached = t.token
    return t.token
  })
}

async function loadChannel(id: string): Promise<SalesChannel> {
  const ch = await prisma.salesChannel.findUnique({ where: { id } })
  if (!ch) throw new ChannelError('El canal no existe.')
  return ch
}

// ───────────── Webhooks ─────────────

export type ReceiveResult = { status: number; inboxId?: string; duplicate?: boolean }

/**
 * Verifica la firma y guarda el aviso una sola vez. No procesa: la ruta responde rápido y el procesamiento
 * corre después. Sin firma válida no se guarda nada (401).
 */
export async function receiveWebhook(channelId: string, headers: Headers, rawBody: string): Promise<ReceiveResult> {
  const ch = await prisma.salesChannel.findUnique({ where: { id: channelId } })
  if (!ch || !isPlatform(ch.platform)) return { status: 404 }
  const meta = webhookMeta(ch.platform, headers)
  // WooCommerce envía un aviso de prueba sin firma al crear el webhook (cuerpo «webhook_id=…»): se acepta y se descarta.
  if (ch.platform === 'WOOCOMMERCE' && !meta.signature && /^webhook_id=\d+$/.test(rawBody.trim())) return { status: 200 }
  const secret = ch.webhookSecret ? decrypt(ch.webhookSecret) : ''
  if (!verifyHmacBase64(secret, rawBody, meta.signature)) return { status: 401 }
  if (ch.status !== 'ACTIVO') return { status: 200 }
  let payload: unknown
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return { status: 400 }
  }
  const eventId = meta.eventId ?? `sin-id:${(payload as { id?: unknown })?.id ?? ''}:${(payload as { updated_at?: unknown; date_modified_gmt?: unknown })?.updated_at ?? (payload as { date_modified_gmt?: unknown })?.date_modified_gmt ?? Date.now()}`
  try {
    const row = await prisma.webhookInbox.create({
      data: { channelId: ch.id, source: `canal:${ch.id}`, externalEventId: eventId.slice(0, 190), topic: meta.topic.slice(0, 80), signatureOk: true, payload: payload as Prisma.InputJsonValue },
      select: { id: true },
    })
    return { status: 200, inboxId: row.id }
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return { status: 200, duplicate: true }
    throw e
  }
}

const SYSTEM = (ch: SalesChannel) => ({ id: '', name: `Canal ${ch.name}` })

async function findOrCreateCustomer(tx: Tx, ch: SalesChannel, o: ChannelOrder): Promise<string | null> {
  const email = o.email?.toLowerCase() ?? null
  if (email) {
    const found = await tx.customer.findFirst({ where: { email: { equals: email, mode: 'insensitive' }, deletedAt: null }, select: { id: true } })
    if (found) return found.id
  }
  if (!email && !o.phone) return null
  const code = await nextSerial(tx, 'cliente')
  const c = await tx.customer.create({
    data: {
      code, name: o.customerName.slice(0, 120), type: 'PARTICULAR', email, phone: o.phone, address: o.address, city: o.city,
      preferredChannel: 'Tienda en línea', acquisitionChannel: ch.name, registeredAt: new Date(), sourceFile: `canal:${ch.code}`,
    },
    select: { id: true },
  })
  return c.id
}

/** Crea el pedido interno a partir del pedido de la tienda: cliente, líneas sin IVA, reserva atómica y pago. */
async function createOrder(tx: Tx, ch: SalesChannel, o: ChannelOrder): Promise<{ id: string; number: string; status: string }> {
  const skus = [...new Set(o.lines.map((l) => l.sku))]
  const links = await tx.channelProductLink.findMany({ where: { channelId: ch.id, externalSku: { in: skus } }, select: { externalSku: true, productId: true } })
  const bySku = new Map(links.map((l) => [l.externalSku, l.productId]))
  const direct = await tx.product.findMany({ where: { sku: { in: skus }, deletedAt: null }, select: { id: true, sku: true } })
  for (const p of direct) if (!bySku.has(p.sku)) bySku.set(p.sku, p.id)
  const missing = skus.filter((s) => !bySku.has(s))
  if (missing.length) throw new ChannelError(`SKU sin producto en el catálogo: ${missing.join(', ')}. Créelo o corrija el SKU en la tienda y reintente.`)
  const products = await tx.product.findMany({ where: { id: { in: [...bySku.values()] } }, select: { id: true, sku: true, name: true, taxRate: true, cost: true, active: true } })
  const prod = new Map(products.map((p) => [p.id, p]))

  let subtotal = 0
  let tax = 0
  const items = o.lines.map((l) => {
    const p = prod.get(bySku.get(l.sku)!)!
    const n = netLine(l.lineTotal, l.quantity, Number(p.taxRate), o.taxIncluded)
    subtotal += n.lineTotal
    tax += n.tax
    return { productId: p.id, description: `${p.sku} · ${p.name}`.slice(0, 200), quantity: l.quantity, unitPrice: n.unitPrice, discountPct: 0, lineTotal: n.lineTotal, unitCost: p.cost }
  })
  const round = (n: number) => Math.round(n * 100) / 100
  const total = round(subtotal + tax)
  const customerId = await findOrCreateCustomer(tx, ch, o)
  const warehouseId = ch.warehouseId ?? (await mainWarehouseId(tx))
  const number = await nextSerial(tx, 'pedido')
  const status = o.state === 'PAGADO' ? 'CONFIRMADO' : 'PENDIENTE'
  const notes = [
    `Pedido ${o.number} de ${ch.name} (${platformLabel(ch.platform)}).`,
    o.shipping > 0 ? `Envío cobrado en la tienda: $${o.shipping.toLocaleString('es-CO')} (no incluido en el total).` : null,
    o.note ? `Nota del cliente: ${o.note}` : null,
  ].filter(Boolean).join(' ').slice(0, 900)
  const order = await tx.order.create({
    data: {
      number, date: new Date(), customerId, status, channel: ch.name.slice(0, 40), channelId: ch.id, isDirectSale: false,
      subtotal: round(subtotal), discount: 0, tax: round(tax), total, paymentStatus: 'PENDIENTE', notes,
      deliveryAddress: [o.address, o.city].filter(Boolean).join(', ') || null, sourceRef: `${ch.platform}:${o.externalId}`, sourceFile: `canal:${ch.code}`, warehouseId,
      items: { create: items },
      history: { create: { toStatus: status, note: `Recibido de ${ch.name} (${o.number})`, userName: SYSTEM(ch).name } },
    },
    select: { id: true, number: true, items: { select: { id: true, productId: true, quantity: true } } },
  })
  await reserveOrderItems(tx, order, SYSTEM(ch), warehouseId)
  await tx.channelOrderLink.create({ data: { channelId: ch.id, externalOrderId: o.externalId, externalNumber: o.number, orderId: order.id, externalStatus: o.state } })
  if (o.state === 'PAGADO' && total > 0) {
    await registerPayment(tx, order.id, { amount: new Prisma.Decimal(total), method: platformLabel(ch.platform), reference: `${ch.code} ${o.number}` }, SYSTEM(ch))
  }
  return { id: order.id, number: order.number, status }
}

/** Registra el pago; devuelve true si con él el pedido pasó de pendiente a confirmado. */
async function markPaid(tx: Tx, ch: SalesChannel, orderId: string, o: ChannelOrder) {
  const ord = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { total: true, paidAmount: true, status: true } })
  const balance = new Prisma.Decimal(ord.total).minus(ord.paidAmount)
  if (balance.gt(0)) await registerPayment(tx, orderId, { amount: balance, method: platformLabel(ch.platform), reference: `${ch.code} ${o.number}` }, SYSTEM(ch))
  const moved = await tx.order.updateMany({ where: { id: orderId, status: 'PENDIENTE' }, data: { status: 'CONFIRMADO' } })
  if (moved.count) await tx.orderStatusHistory.create({ data: { orderId, fromStatus: 'PENDIENTE', toStatus: 'CONFIRMADO', note: `Pago aprobado en ${ch.name}`, userName: SYSTEM(ch).name } })
  return moved.count > 0
}

export type ProcessOutcome = { status: 'PROCESADO' | 'IGNORADO' | 'ERROR'; message: string; orderId?: string; /** El pedido quedó confirmado: Bodega ya puede prepararlo. */ ready?: boolean }

/** Aplica un pedido de la tienda: crea, marca pagado, cancela o no hace nada. Idempotente por ChannelOrderLink. */
export async function applyChannelOrder(ch: SalesChannel, o: ChannelOrder): Promise<ProcessOutcome> {
  const errors = validateOrder(o)
  if (errors.length) return { status: 'ERROR', message: errors.join(' ') }
  try {
    return await applyOnce(ch, o)
  } catch (e) {
    // Dos avisos del mismo pedido a la vez: el segundo choca con la clave única del vínculo y se reaplica sobre el pedido ya creado.
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return applyOnce(ch, o)
    throw e
  }
}

function applyOnce(ch: SalesChannel, o: ChannelOrder): Promise<ProcessOutcome> {
  return prisma.$transaction(async (tx) => {
    const link = await tx.channelOrderLink.findUnique({ where: { channelId_externalOrderId: { channelId: ch.id, externalOrderId: o.externalId } }, select: { orderId: true, order: { select: { number: true, status: true, paymentStatus: true } } } })
    const action = decideAction(o, link ? link.order : null)
    if (link) await tx.channelOrderLink.update({ where: { orderId: link.orderId }, data: { externalStatus: o.state } })
    switch (action) {
      case 'CREAR': {
        const r = await createOrder(tx, ch, o)
        return { status: 'PROCESADO', message: `Pedido ${r.number} creado (${o.state === 'PAGADO' ? 'pagado' : 'pago pendiente'}) y stock reservado.`, orderId: r.id, ready: r.status === 'CONFIRMADO' }
      }
      case 'MARCAR_PAGADO':
        return { status: 'PROCESADO', ready: await markPaid(tx, ch, link!.orderId, o), message: `Pago registrado en ${link!.order.number}.`, orderId: link!.orderId }
      case 'CANCELAR':
        await cancelOrder(tx, link!.orderId, `Cancelado en ${ch.name} (${o.number})`, SYSTEM(ch))
        return { status: 'PROCESADO', message: `Pedido ${link!.order.number} cancelado y reservas liberadas.`, orderId: link!.orderId }
      case 'IGNORAR':
        return { status: 'IGNORADO', message: `El pedido ${o.number} llegó cancelado o reembolsado y no existe en CarSystem360.` }
      default:
        return { status: 'IGNORADO', message: link ? `Sin cambios para ${link.order.number}.` : 'Sin cambios.', orderId: link?.orderId }
    }
  }, { timeout: 30_000 })
}

/** Procesa un aviso de la bandeja. Se puede reintentar: los pedidos no se duplican. */
export async function processInbox(inboxId: string): Promise<ProcessOutcome> {
  const row = await prisma.webhookInbox.findUnique({ where: { id: inboxId }, include: { channel: true } })
  if (!row) return { status: 'ERROR', message: 'El aviso no existe.' }
  if (row.status === 'PROCESADO') return { status: 'PROCESADO', message: 'Ya estaba procesado.', orderId: row.orderId ?? undefined }
  await prisma.webhookInbox.update({ where: { id: row.id }, data: { attempts: { increment: 1 } } })
  let out: ProcessOutcome
  try {
    if (!row.channel || !isPlatform(row.channel.platform)) throw new ChannelError('El canal del aviso ya no existe.')
    if (!/order/i.test(row.topic)) out = { status: 'IGNORADO', message: `Tema ${row.topic} no se procesa.` }
    else out = await applyChannelOrder(row.channel, parseOrder(row.channel.platform as Platform, row.payload))
  } catch (e) {
    out = { status: 'ERROR', message: e instanceof FlowError || e instanceof ChannelError ? e.message : shortError(e) }
    if (!(e instanceof FlowError || e instanceof ChannelError)) console.error('Error procesando aviso de canal', row.id, e)
  }
  await prisma.webhookInbox.update({
    where: { id: row.id },
    data: { status: out.status, lastError: out.status === 'ERROR' ? out.message : null, orderId: out.orderId ?? row.orderId, processedAt: out.status === 'ERROR' ? null : new Date() },
  })
  if (out.ready && out.orderId) {
    const o = await prisma.order.findUnique({ where: { id: out.orderId }, select: { number: true, items: { select: { quantity: true } } } })
    if (o) await notifyNewOrder({ number: o.number, units: o.items.reduce((s, i) => s + i.quantity, 0) })
  }
  if (out.status === 'PROCESADO' && out.orderId && row.channel) await syncChannelSafe(row.channel.id, { onlyOrderId: out.orderId })
  return out
}

// ───────────── Productos, stock y precios ─────────────

/** Empareja por SKU los productos activos del catálogo con las variantes de la tienda. */
export async function linkProducts(channelId: string) {
  const ch = await loadChannel(channelId)
  const variants = await connectorFor(ch).listVariants()
  const products = await prisma.product.findMany({ where: { deletedAt: null, active: true }, select: { id: true, sku: true } })
  const bySku = new Map(products.map((p) => [p.sku.trim().toUpperCase(), p.id]))
  const seen = new Set<string>()
  let linked = 0
  const unmatched: string[] = []
  const duplicated: string[] = []
  for (const v of variants) {
    const key = v.sku.toUpperCase()
    const productId = bySku.get(key)
    if (!productId) { unmatched.push(v.sku); continue }
    if (seen.has(productId)) { duplicated.push(v.sku); continue }
    seen.add(productId)
    await prisma.$transaction(async (tx) => {
      await tx.channelProductLink.deleteMany({ where: { channelId: ch.id, externalVariantId: v.variantId, NOT: { productId } } })
      await tx.channelProductLink.upsert({
        where: { channelId_productId: { channelId: ch.id, productId } },
        create: { channelId: ch.id, productId, externalProductId: v.productId, externalVariantId: v.variantId, externalInventoryId: v.inventoryId, externalSku: v.sku },
        update: { externalProductId: v.productId, externalVariantId: v.variantId, externalInventoryId: v.inventoryId, externalSku: v.sku, syncError: null },
      })
    })
    linked++
  }
  return { variants: variants.length, linked, unmatched: unmatched.slice(0, 20), unmatchedCount: unmatched.length, duplicated: duplicated.slice(0, 10) }
}

/** Publica en la tienda el stock disponible (y el precio, si el canal lo tiene activo) de los productos vinculados. */
export async function syncChannel(channelId: string, opts: { onlyOrderId?: string; force?: boolean } = {}) {
  const ch = await loadChannel(channelId)
  if (ch.status !== 'ACTIVO') return { pushed: 0, errors: 0, skipped: 0 }
  let productFilter: string[] | undefined
  if (opts.onlyOrderId) productFilter = (await prisma.orderItem.findMany({ where: { orderId: opts.onlyOrderId }, select: { productId: true } })).map((i) => i.productId)
  const links = await prisma.channelProductLink.findMany({
    where: { channelId: ch.id, ...(productFilter ? { productId: { in: productFilter } } : {}) },
    include: { product: { select: { price: true, taxRate: true, active: true, deletedAt: true } } },
  })
  if (!links.length) return { pushed: 0, errors: 0, skipped: 0 }
  const warehouseId = ch.warehouseId ?? (await prisma.$transaction((tx) => mainWarehouseId(tx)))
  const stocks = await prisma.warehouseStock.findMany({ where: { warehouseId, productId: { in: links.map((l) => l.productId) } }, select: { productId: true, onHand: true, reserved: true } })
  const stockOf = new Map(stocks.map((s) => [s.productId, s]))
  const conn = connectorFor(ch)
  let pushed = 0
  let errors = 0
  let skipped = 0
  for (const l of links) {
    const s = stockOf.get(l.productId)
    const qty = l.product.active && !l.product.deletedAt ? publishedQty(s?.onHand ?? 0, s?.reserved ?? 0, ch.stockBuffer) : 0
    // Precio al público con IVA (la tienda muestra precios con IVA incluido).
    const gross = Math.round(Number(l.product.price) * (ch.pricesIncludeTax ? 1 + Number(l.product.taxRate) / 100 : 1))
    const priceChanged = ch.syncPrices && (l.lastPushedPrice == null || Number(l.lastPushedPrice) !== gross)
    const qtyChanged = l.lastPushedQty == null || l.lastPushedQty !== qty
    if (!opts.force && !priceChanged && !qtyChanged) { skipped++; continue }
    try {
      if (opts.force || qtyChanged) await conn.pushStock(l, qty)
      if (ch.syncPrices && (opts.force || priceChanged)) await conn.pushPrice(l, gross)
      await prisma.channelProductLink.update({ where: { id: l.id }, data: { lastPushedQty: qty, ...(ch.syncPrices ? { lastPushedPrice: gross } : {}), lastPushedAt: new Date(), syncError: null } })
      pushed++
    } catch (e) {
      errors++
      await prisma.channelProductLink.update({ where: { id: l.id }, data: { syncError: shortError(e) } })
      if (!(e instanceof ChannelApiError)) console.error('Error publicando stock en canal', ch.code, e)
    }
  }
  if (!opts.onlyOrderId) await prisma.salesChannel.update({ where: { id: ch.id }, data: { lastSyncAt: new Date(), lastSyncNote: `${pushed} actualizado(s), ${skipped} sin cambios, ${errors} con error.` } })
  return { pushed, errors, skipped }
}

/** Igual que syncChannel, pero nunca lanza (para usar después de un pedido o un despacho). */
export async function syncChannelSafe(channelId: string, opts: { onlyOrderId?: string } = {}) {
  try {
    return await syncChannel(channelId, opts)
  } catch (e) {
    console.error('No se pudo sincronizar el canal', channelId, shortError(e))
    return null
  }
}

/** Publica el stock de los productos de un pedido en todos los canales activos (tras despacho o cancelación interna). */
export async function syncProductsOfOrder(orderId: string) {
  const items = await prisma.orderItem.findMany({ where: { orderId }, select: { productId: true } })
  if (!items.length) return
  const channels = await prisma.channelProductLink.findMany({ where: { productId: { in: items.map((i) => i.productId) }, channel: { status: 'ACTIVO' } }, distinct: ['channelId'], select: { channelId: true } })
  for (const c of channels) await syncChannelSafe(c.channelId, { onlyOrderId: orderId })
}

// ───────────── Conciliación y despacho ─────────────

/** Trae los pedidos modificados en la tienda desde la última conciliación (máximo 7 días) y los aplica. */
export async function pullOrders(channelId: string) {
  const ch = await loadChannel(channelId)
  if (ch.status !== 'ACTIVO') throw new ChannelError('El canal está inactivo.')
  const floor = Date.now() - 7 * 864e5
  const since = new Date(Math.max(floor, (ch.lastPullAt?.getTime() ?? floor) - 15 * 60_000))
  const started = new Date()
  const orders = await connectorFor(ch).recentOrders(since)
  const result = { total: orders.length, creados: 0, actualizados: 0, sinCambios: 0, errores: [] as string[] }
  for (const o of orders) {
    let out: ProcessOutcome
    try {
      out = await applyChannelOrder(ch, o)
    } catch (e) {
      out = { status: 'ERROR', message: e instanceof FlowError || e instanceof ChannelError ? e.message : shortError(e) }
    }
    if (out.status === 'ERROR') {
      result.errores.push(`${o.number}: ${out.message}`)
      await prisma.webhookInbox.upsert({
        where: { source_externalEventId: { source: `canal:${ch.id}`, externalEventId: `conciliacion:${o.externalId}` } },
        create: { channelId: ch.id, source: `canal:${ch.id}`, externalEventId: `conciliacion:${o.externalId}`, topic: 'conciliacion/pedido', signatureOk: true, payload: o as unknown as Prisma.InputJsonValue, status: 'ERROR', attempts: 1, lastError: out.message },
        update: { status: 'ERROR', attempts: { increment: 1 }, lastError: out.message, payload: o as unknown as Prisma.InputJsonValue },
      })
    } else if (/creado/.test(out.message)) result.creados++
    else if (out.status === 'PROCESADO') result.actualizados++
    else result.sinCambios++
  }
  await prisma.salesChannel.update({ where: { id: ch.id }, data: { lastPullAt: started } })
  return result
}

/** Reprocesa un aviso guardado por la conciliación (su payload ya está en formato común). */
export async function retryInbox(inboxId: string): Promise<ProcessOutcome> {
  const row = await prisma.webhookInbox.findUnique({ where: { id: inboxId }, include: { channel: true } })
  if (!row) return { status: 'ERROR', message: 'El aviso no existe.' }
  if (row.topic !== 'conciliacion/pedido') return processInbox(inboxId)
  if (!row.channel) return { status: 'ERROR', message: 'El canal del aviso ya no existe.' }
  let out: ProcessOutcome
  try {
    out = await applyChannelOrder(row.channel, row.payload as unknown as ChannelOrder)
  } catch (e) {
    out = { status: 'ERROR', message: e instanceof FlowError || e instanceof ChannelError ? e.message : shortError(e) }
  }
  await prisma.webhookInbox.update({ where: { id: row.id }, data: { status: out.status, attempts: { increment: 1 }, lastError: out.status === 'ERROR' ? out.message : null, orderId: out.orderId ?? row.orderId, processedAt: out.status === 'ERROR' ? null : new Date() } })
  return out
}

/** Tras despachar un pedido de una tienda: lo marca enviado allá y publica el stock nuevo. Nunca lanza. */
export async function notifyDispatch(orderId: string) {
  try {
    const link = await prisma.channelOrderLink.findUnique({ where: { orderId }, include: { channel: true } })
    if (link && link.channel.status === 'ACTIVO' && !link.fulfilledAt) {
      try {
        await connectorFor(link.channel).fulfill(link.externalOrderId)
        await prisma.channelOrderLink.update({ where: { id: link.id }, data: { fulfilledAt: new Date(), fulfillError: null } })
      } catch (e) {
        await prisma.channelOrderLink.update({ where: { id: link.id }, data: { fulfillError: shortError(e) } })
      }
    }
    await syncProductsOfOrder(orderId)
  } catch (e) {
    console.error('No se pudo avisar el despacho al canal', orderId, shortError(e))
  }
}
