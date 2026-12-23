// Canales de venta (Shopify y WooCommerce): reglas puras y flujo completo contra un PostgreSQL desechable.
import { createHmac } from 'node:crypto'
import { execSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '@prisma/client'
import {
  decideAction, fromShopifyGraphql, fromShopifyWebhook, fromWoo, netLine, normalizeStoreUrl, publishedQty, shortError, validateOrder, verifyHmacBase64, webhookMeta,
  type ChannelOrder,
} from '../lib/canales/reglas'

// Los avisos internos importan la sesión, que aquí no existe.
vi.mock('@/auth', () => ({ auth: async () => null }))

process.env.CHANNEL_SECRETS_KEY = 'x'.repeat(32)

const sign = (secret: string, body: string) => createHmac('sha256', secret).update(body, 'utf8').digest('base64')

const shopifyOrder = {
  id: 820982911946154500, name: '#1001', email: 'Ana@Example.com', financial_status: 'paid', cancelled_at: null, taxes_included: true, currency: 'COP',
  total_price: '250000.00', total_shipping_price_set: { shop_money: { amount: '12000.00' } },
  customer: { first_name: 'Ana', last_name: 'Pérez', email: 'ana@example.com', phone: '+573001112233' },
  shipping_address: { address1: 'Cra 7 # 10-20', address2: 'Apto 301', city: 'Bogotá', phone: '+573001112233' },
  line_items: [{ sku: 'FR-001', name: 'Pastilla de freno', quantity: 2, price: '119000.00', discount_allocations: [{ amount: '0.00' }] }],
}

const wooOrder = {
  id: 727, number: '727', status: 'processing', currency: 'COP', total: '238000.00', shipping_total: '0.00', date_paid: '2026-12-17T10:00:00',
  billing: { first_name: 'Luis', last_name: 'Gómez', email: 'luis@example.com', phone: '3105550000', address_1: 'Calle 50 # 20-10', city: 'Medellín' },
  shipping: { first_name: '', last_name: '', address_1: '', city: '' },
  line_items: [{ sku: 'FR-001', name: 'Pastilla de freno', quantity: 2, price: 100000, total: '200000.00', total_tax: '38000.00' }],
}

describe('Firma de los avisos', () => {
  const body = JSON.stringify(shopifyOrder)
  it('acepta la firma HMAC-SHA256 en base64 y rechaza cualquier cambio', () => {
    expect(verifyHmacBase64('secreto', body, sign('secreto', body))).toBe(true)
    expect(verifyHmacBase64('secreto', `${body} `, sign('secreto', body))).toBe(false)
    expect(verifyHmacBase64('otro', body, sign('secreto', body))).toBe(false)
    expect(verifyHmacBase64('secreto', body, null)).toBe(false)
    expect(verifyHmacBase64('', body, sign('', body))).toBe(false)
  })
  it('lee las cabeceras de cada plataforma', () => {
    const s = webhookMeta('SHOPIFY', new Headers({ 'x-shopify-hmac-sha256': 'abc', 'x-shopify-webhook-id': 'w-1', 'x-shopify-topic': 'orders/create' }))
    expect(s).toEqual({ signature: 'abc', eventId: 'w-1', topic: 'orders/create' })
    const w = webhookMeta('WOOCOMMERCE', new Headers({ 'x-wc-webhook-signature': 'def', 'x-wc-webhook-delivery-id': '99', 'x-wc-webhook-topic': 'order.created' }))
    expect(w).toEqual({ signature: 'def', eventId: '99', topic: 'order.created' })
  })
})

describe('Lectura de pedidos', () => {
  it('Shopify (webhook): pagado, cliente, dirección y líneas con IVA incluido', () => {
    const o = fromShopifyWebhook(shopifyOrder)
    expect(o).toMatchObject({ externalId: '820982911946154500', number: '#1001', state: 'PAGADO', customerName: 'Ana Pérez', city: 'Bogotá', taxIncluded: true, shipping: 12000 })
    expect(o.address).toBe('Cra 7 # 10-20, Apto 301')
    expect(o.lines).toEqual([{ sku: 'FR-001', name: 'Pastilla de freno', quantity: 2, lineTotal: 238000 }])
    expect(fromShopifyWebhook({ ...shopifyOrder, cancelled_at: '2026-12-17' }).state).toBe('CANCELADO')
    expect(fromShopifyWebhook({ ...shopifyOrder, financial_status: 'pending' }).state).toBe('PENDIENTE')
  })
  it('Shopify (GraphQL) usa el mismo id que el webhook', () => {
    const o = fromShopifyGraphql({
      legacyResourceId: '820982911946154500', name: '#1001', displayFinancialStatus: 'PAID', taxesIncluded: true, currencyCode: 'COP',
      totalPriceSet: { shopMoney: { amount: '238000' } }, lineItems: { nodes: [{ sku: 'FR-001', name: 'Pastilla', quantity: 2, discountedTotalSet: { shopMoney: { amount: '238000' } } }] },
    })
    expect(o).toMatchObject({ externalId: '820982911946154500', state: 'PAGADO', lines: [{ sku: 'FR-001', quantity: 2, lineTotal: 238000 }] })
  })
  it('WooCommerce: estados y líneas sin IVA', () => {
    const o = fromWoo(wooOrder)
    expect(o).toMatchObject({ externalId: '727', number: '#727', state: 'PAGADO', customerName: 'Luis Gómez', city: 'Medellín', taxIncluded: false })
    expect(o.lines[0].lineTotal).toBe(200000)
    expect(fromWoo({ ...wooOrder, status: 'pending', date_paid: null }).state).toBe('PENDIENTE')
    expect(fromWoo({ ...wooOrder, status: 'cancelled' }).state).toBe('CANCELADO')
    expect(fromWoo({ ...wooOrder, status: 'refunded' }).state).toBe('REEMBOLSADO')
  })
  it('valida moneda, SKU y cantidades', () => {
    const o = fromWoo(wooOrder)
    expect(validateOrder(o)).toEqual([])
    expect(validateOrder({ ...o, currency: 'USD' })[0]).toMatch(/COP/)
    expect(validateOrder({ ...o, lines: [{ ...o.lines[0], sku: '' }] })[0]).toMatch(/SKU/)
    expect(validateOrder({ ...o, lines: [] })[0]).toMatch(/no tiene productos/)
  })
})

describe('Precios, stock y decisiones', () => {
  it('quita el IVA del valor cobrado con la tarifa del producto', () => {
    expect(netLine(238000, 2, 19, true)).toEqual({ unitPrice: 100000, lineTotal: 200000, tax: 38000 })
    expect(netLine(200000, 2, 19, false)).toEqual({ unitPrice: 100000, lineTotal: 200000, tax: 38000 })
    expect(netLine(50000, 1, 0, true)).toEqual({ unitPrice: 50000, lineTotal: 50000, tax: 0 })
  })
  it('publica disponible menos colchón, nunca negativo', () => {
    expect(publishedQty(10, 3, 2)).toBe(5)
    expect(publishedQty(2, 2, 0)).toBe(0)
    expect(publishedQty(1, 0, 5)).toBe(0)
    expect(publishedQty(4, 0, -3)).toBe(4)
  })
  it('decide qué hacer con cada aviso', () => {
    const o = fromWoo(wooOrder)
    expect(decideAction(o, null)).toBe('CREAR')
    expect(decideAction({ ...o, state: 'CANCELADO' }, null)).toBe('IGNORAR')
    expect(decideAction(o, { status: 'PENDIENTE', paymentStatus: 'PENDIENTE' })).toBe('MARCAR_PAGADO')
    expect(decideAction(o, { status: 'CONFIRMADO', paymentStatus: 'PAGADO' })).toBe('NADA')
    expect(decideAction({ ...o, state: 'CANCELADO' }, { status: 'CONFIRMADO', paymentStatus: 'PAGADO' })).toBe('CANCELAR')
    expect(decideAction({ ...o, state: 'CANCELADO' }, { status: 'DESPACHADO', paymentStatus: 'PAGADO' })).toBe('NADA')
  })
  it('valida la dirección de la tienda', () => {
    expect(normalizeStoreUrl('mitienda.myshopify.com/')).toBe('https://mitienda.myshopify.com')
    expect(normalizeStoreUrl('https://Tienda.com/shop/')).toBe('https://tienda.com/shop')
    expect(normalizeStoreUrl('http://tienda.com')).toBeNull()
    expect(normalizeStoreUrl('https://localhost')).toBeNull()
    expect(normalizeStoreUrl('https://user:pw@tienda.com')).toBeNull()
  })
  it('oculta claves en los mensajes de error', () => {
    expect(shortError(new Error('fallo con ck_abc123 y cs_def456'))).toBe('fallo con ck_*** y cs_***')
  })
})

describe('Cifrado de credenciales', () => {
  it('cifra y descifra; un texto alterado no abre', async () => {
    const { encrypt, decrypt } = await import('../lib/canales/cifrado')
    const t = encrypt('{"consumerKey":"k"}')
    expect(t.startsWith('v1.')).toBe(true)
    expect(t).not.toContain('consumerKey')
    expect(decrypt(t)).toBe('{"consumerKey":"k"}')
    const parts = t.split('.')
    parts[3] = Buffer.from('otro').toString('base64url')
    expect(() => decrypt(parts.join('.'))).toThrow(/No se pudo abrir/)
  })
})

// ───────────── Flujo con base de datos ─────────────

const baseUrl = process.env.TEST_DATABASE_URL

function withDb(u: string, name: string) {
  const url = new URL(u)
  url.pathname = `/${name}`
  return url.toString()
}

describe.skipIf(!baseUrl)('Pedidos de tiendas en línea (PostgreSQL real)', () => {
  let db: PrismaClient
  let svc: typeof import('../lib/canales/servicio')
  let channelId: string
  let productId: string
  const secret = 'secreto-de-prueba'

  beforeAll(async () => {
    if (/supabase|pooler/i.test(baseUrl!)) throw new Error('TEST_DATABASE_URL debe ser una base local desechable, no Supabase.')
    const dbName = `${new URL(baseUrl!).pathname.slice(1) || 'cs360'}_canales`
    const admin = new PrismaClient({ datasourceUrl: baseUrl })
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`)
    await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`)
    await admin.$disconnect()
    const url = withDb(baseUrl!, dbName)
    execSync('npx prisma db push --skip-generate', { env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }, stdio: 'pipe' })
    process.env.DATABASE_URL = `${url}${url.includes('?') ? '&' : '?'}connection_limit=10`
    db = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL })
    svc = await import('../lib/canales/servicio')
    const { encrypt } = await import('../lib/canales/cifrado')
    const { mainWarehouseId, applyStock } = await import('../lib/stock')
    const categoryId = (await db.productCategory.create({ data: { name: 'Frenos' } })).id
    productId = (await db.product.create({ data: { sku: 'FR-001', name: 'Pastilla de freno', categoryId, price: 100_000, cost: 60_000, taxRate: 19 } })).id
    const main = await db.$transaction((tx) => mainWarehouseId(tx))
    await db.$transaction((tx) => applyStock(tx, productId, [{ warehouseId: main, onHand: 5 }]))
    await db.role.create({ data: { code: 'BODEGA', name: 'Bodega' } })
    await db.user.create({ data: { email: 'bodega@cs360.test', name: 'Bodega', roleCode: 'BODEGA' } })
    channelId = (await db.salesChannel.create({
      data: { code: 'CANAL-01', name: 'Tienda web', platform: 'WOOCOMMERCE', storeUrl: 'https://tienda.example.com', credentials: encrypt(JSON.stringify({ consumerKey: 'k', consumerSecret: 's' })), webhookSecret: encrypt(secret) },
    })).id
  }, 180_000)

  afterAll(async () => {
    await db?.$disconnect()
    const { prisma } = await import('../lib/db')
    await prisma.$disconnect()
  })

  const post = (body: unknown, deliveryId: string, signature?: string) => {
    const raw = JSON.stringify(body)
    const h = new Headers({ 'x-wc-webhook-topic': 'order.created', 'x-wc-webhook-delivery-id': deliveryId, 'x-wc-webhook-signature': signature ?? sign(secret, raw) })
    return svc.receiveWebhook(channelId, h, raw)
  }

  it('rechaza un aviso sin firma válida y no guarda nada', async () => {
    expect((await post(wooOrder, 'd-0', 'firma-falsa')).status).toBe(401)
    expect(await db.webhookInbox.count()).toBe(0)
  })

  it('crea el pedido pagado, el cliente, la reserva y el pago; un aviso repetido no duplica', async () => {
    const r = await post(wooOrder, 'd-1')
    expect(r.status).toBe(200)
    const out = await svc.processInbox(r.inboxId!)
    expect(out.status).toBe('PROCESADO')
    const order = await db.order.findUniqueOrThrow({ where: { id: out.orderId! }, include: { items: true, payments: true, customer: true } })
    expect(order).toMatchObject({ status: 'CONFIRMADO', paymentStatus: 'PAGADO', channelId })
    expect(Number(order.subtotal)).toBe(200_000)
    expect(Number(order.tax)).toBe(38_000)
    expect(Number(order.total)).toBe(238_000)
    expect(order.items[0]).toMatchObject({ productId, quantity: 2 })
    expect(Number(order.items[0].unitPrice)).toBe(100_000)
    expect(order.payments).toHaveLength(1)
    expect(order.customer?.email).toBe('luis@example.com')
    expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stockReserved).toBe(2)

    expect(await db.notification.count({ where: { title: `Pedido ${order.number} por preparar` } })).toBe(1)

    expect((await post(wooOrder, 'd-1')).duplicate).toBe(true)
    const again = await post({ ...wooOrder }, 'd-2')
    expect((await svc.processInbox(again.inboxId!)).status).toBe('IGNORADO')
    expect(await db.order.count()).toBe(1)
    expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stockReserved).toBe(2)
  })

  it('pendiente → pagado y cancelado en la tienda libera la reserva', async () => {
    const pending = { ...wooOrder, id: 728, number: '728', status: 'pending', date_paid: null }
    const r1 = await post(pending, 'd-3')
    const o1 = await svc.processInbox(r1.inboxId!)
    expect((await db.order.findUniqueOrThrow({ where: { id: o1.orderId! } })).status).toBe('PENDIENTE')
    // Sin pago, Bodega todavía no recibe aviso.
    expect(await db.notification.count()).toBe(1)
    const r2 = await post({ ...pending, status: 'processing', date_paid: '2026-12-17' }, 'd-4')
    await svc.processInbox(r2.inboxId!)
    expect(await db.order.findUniqueOrThrow({ where: { id: o1.orderId! } })).toMatchObject({ status: 'CONFIRMADO', paymentStatus: 'PAGADO' })
    expect(await db.notification.count()).toBe(2)
    const r3 = await post({ ...pending, status: 'cancelled' }, 'd-5')
    await svc.processInbox(r3.inboxId!)
    expect((await db.order.findUniqueOrThrow({ where: { id: o1.orderId! } })).status).toBe('CANCELADO')
    expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stockReserved).toBe(2)
  })

  it('SKU desconocido o sin stock: queda con error, sin pedido, y se puede reintentar', async () => {
    const bad = { ...wooOrder, id: 729, number: '729', line_items: [{ ...wooOrder.line_items[0], sku: 'NO-EXISTE' }] }
    const r = await post(bad, 'd-6')
    const out = await svc.processInbox(r.inboxId!)
    expect(out.status).toBe('ERROR')
    expect(out.message).toMatch(/NO-EXISTE/)
    const big = { ...wooOrder, id: 730, number: '730', line_items: [{ ...wooOrder.line_items[0], quantity: 50, total: '5000000' }] }
    const r2 = await post(big, 'd-7')
    const out2 = await svc.processInbox(r2.inboxId!)
    expect(out2.status).toBe('ERROR')
    expect(out2.message).toMatch(/insuficiente/)
    expect(await db.order.count()).toBe(2)
    expect((await db.webhookInbox.findUniqueOrThrow({ where: { id: r2.inboxId! } })).status).toBe('ERROR')
    expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stockReserved).toBe(2)
  })

  it('dos avisos distintos del mismo pedido al mismo tiempo crean un solo pedido', async () => {
    const o = { ...wooOrder, id: 731, number: '731', line_items: [{ ...wooOrder.line_items[0], quantity: 1, total: '100000' }] }
    const parsed: ChannelOrder = fromWoo(o)
    const ch = await db.salesChannel.findUniqueOrThrow({ where: { id: channelId } })
    const results = await Promise.allSettled([svc.applyChannelOrder(ch, parsed), svc.applyChannelOrder(ch, parsed)])
    expect(await db.channelOrderLink.count({ where: { externalOrderId: '731' } })).toBe(1)
    expect(results.every((x) => x.status === 'fulfilled')).toBe(true)
    expect(results.filter((x) => x.status === 'fulfilled' && x.value.status === 'PROCESADO').length).toBe(1)
    const p = await db.product.findUniqueOrThrow({ where: { id: productId } })
    expect(p.stockReserved).toBe(3)
  })
})
