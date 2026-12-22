// Canales de venta en línea (Shopify y WooCommerce): reglas puras, sin base de datos ni red (Vitest).
// Firma de webhooks, lectura de pedidos de cada plataforma a un formato común, precios sin IVA y stock publicado.
import { createHmac, timingSafeEqual } from 'node:crypto'

export const PLATFORMS = {
  SHOPIFY: { label: 'Shopify' },
  WOOCOMMERCE: { label: 'WooCommerce' },
} as const
export type Platform = keyof typeof PLATFORMS

export const isPlatform = (v: unknown): v is Platform => typeof v === 'string' && v in PLATFORMS
export const platformLabel = (p: string) => (isPlatform(p) ? PLATFORMS[p].label : p)

/** Versión de la API Admin GraphQL de Shopify (estable de octubre de 2026). */
export const SHOPIFY_API_VERSION = '2026-10'

/** Eventos que se suscriben en cada plataforma. */
export const SHOPIFY_TOPICS = ['ORDERS_CREATE', 'ORDERS_UPDATED', 'ORDERS_CANCELLED'] as const
export const WOO_TOPICS = ['order.created', 'order.updated'] as const

/**
 * Firma de Shopify y de WooCommerce: HMAC-SHA256 del cuerpo crudo con el secreto, en base64.
 * Shopify la envía en X-Shopify-Hmac-Sha256 y WooCommerce en X-WC-Webhook-Signature.
 */
export function verifyHmacBase64(secret: string, rawBody: string, signature: string | null): boolean {
  if (!secret || !signature) return false
  const expected = Buffer.from(createHmac('sha256', secret).update(rawBody, 'utf8').digest('base64'))
  const got = Buffer.from(signature.trim())
  return got.length === expected.length && timingSafeEqual(got, expected)
}

/** Datos que identifican un aviso, leídos de las cabeceras de cada plataforma. */
export function webhookMeta(platform: Platform, h: Headers): { signature: string | null; eventId: string | null; topic: string } {
  if (platform === 'SHOPIFY') {
    return {
      signature: h.get('x-shopify-hmac-sha256'),
      eventId: h.get('x-shopify-webhook-id') ?? h.get('x-shopify-event-id'),
      topic: h.get('x-shopify-topic') ?? 'desconocido',
    }
  }
  return {
    signature: h.get('x-wc-webhook-signature'),
    eventId: h.get('x-wc-webhook-delivery-id'),
    topic: h.get('x-wc-webhook-topic') ?? 'desconocido',
  }
}

/** Normaliza la dirección de la tienda: https obligatorio, sin barra final ni ruta. */
export function normalizeStoreUrl(raw: string): string | null {
  let s = raw.trim()
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`
  let u: URL
  try {
    u = new URL(s)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || !u.hostname.includes('.') || u.username || u.password) return null
  // Una tienda siempre tiene dominio: ni direcciones IP ni nombres de redes internas (lib/canales/red.ts revisa además el DNS).
  const host = u.hostname.replace(/\.$/, '')
  if (/^[\d.]+$/.test(host) || host.includes(':') || !host.includes('.') || /(^|\.)(localhost|local|internal|lan|home\.arpa)$/i.test(host)) return null
  const path = u.pathname.replace(/\/+$/, '')
  return `https://${u.host.toLowerCase()}${path}`
}

/** Dirección de administración de Shopify (https://<tienda>.myshopify.com). */
export const isShopifyAdminUrl = (url: string) => /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(new URL(url).hostname)

// ───────────── Pedido en formato común ─────────────

export type PaymentState = 'PAGADO' | 'PENDIENTE' | 'CANCELADO' | 'REEMBOLSADO'

export interface ChannelOrderLine {
  sku: string
  name: string
  quantity: number
  /** Valor cobrado por la línea, ya con descuentos. Incluye IVA si taxIncluded. */
  lineTotal: number
}

export interface ChannelOrder {
  externalId: string
  number: string
  state: PaymentState
  email: string | null
  customerName: string
  phone: string | null
  address: string | null
  city: string | null
  currency: string
  taxIncluded: boolean
  total: number
  shipping: number
  note: string | null
  lines: ChannelOrderLine[]
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) ? n : 0
}
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null)
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const joinName = (...p: (string | null)[]) => p.filter(Boolean).join(' ').trim()
const joinAddr = (...p: (string | null)[]) => p.filter(Boolean).join(', ') || null

/** Pedido del webhook REST de Shopify (orders/create, orders/updated, orders/cancelled). */
export function fromShopifyWebhook(payload: unknown): ChannelOrder {
  const o = obj(payload)
  const cust = obj(o.customer)
  const ship = obj(o.shipping_address)
  const bill = obj(o.billing_address)
  const fin = String(o.financial_status ?? '').toLowerCase()
  const shippingSet = obj(obj(o.total_shipping_price_set).shop_money)
  const state: PaymentState = o.cancelled_at ? 'CANCELADO' : fin === 'paid' ? 'PAGADO' : fin === 'refunded' || fin === 'voided' ? 'REEMBOLSADO' : 'PENDIENTE'
  return {
    externalId: String(o.id ?? ''),
    number: str(o.name) ?? String(o.order_number ?? o.id ?? ''),
    state,
    email: str(o.email) ?? str(o.contact_email) ?? str(cust.email),
    customerName: joinName(str(cust.first_name), str(cust.last_name)) || str(ship.name) || str(bill.name) || 'Cliente tienda en línea',
    phone: str(o.phone) ?? str(ship.phone) ?? str(cust.phone) ?? str(bill.phone),
    address: joinAddr(str(ship.address1), str(ship.address2)) ?? joinAddr(str(bill.address1), str(bill.address2)),
    city: str(ship.city) ?? str(bill.city),
    currency: str(o.currency) ?? 'COP',
    taxIncluded: o.taxes_included !== false,
    total: num(o.total_price),
    shipping: num(shippingSet.amount),
    note: str(o.note),
    lines: arr(o.line_items).map((x) => {
      const l = obj(x)
      const discount = arr(l.discount_allocations).reduce<number>((s, d) => s + num(obj(d).amount), 0)
      const qty = Math.trunc(num(l.quantity))
      return { sku: str(l.sku) ?? '', name: str(l.name) ?? str(l.title) ?? 'Producto', quantity: qty, lineTotal: num(l.price) * qty - discount }
    }),
  }
}

/** Pedido leído con la API GraphQL de Shopify (consulta de pedidos recientes). */
export function fromShopifyGraphql(node: unknown): ChannelOrder {
  const o = obj(node)
  const money = (v: unknown) => num(obj(obj(v).shopMoney).amount)
  const cust = obj(o.customer)
  const ship = obj(o.shippingAddress)
  const fin = String(o.displayFinancialStatus ?? '').toUpperCase()
  const state: PaymentState = o.cancelledAt ? 'CANCELADO' : fin === 'PAID' ? 'PAGADO' : fin === 'REFUNDED' || fin === 'VOIDED' ? 'REEMBOLSADO' : 'PENDIENTE'
  return {
    externalId: String(o.legacyResourceId ?? ''),
    number: str(o.name) ?? String(o.legacyResourceId ?? ''),
    state,
    email: str(o.email) ?? str(cust.email),
    customerName: joinName(str(cust.firstName), str(cust.lastName)) || str(ship.name) || 'Cliente tienda en línea',
    phone: str(o.phone) ?? str(ship.phone) ?? str(cust.phone),
    address: joinAddr(str(ship.address1), str(ship.address2)),
    city: str(ship.city),
    currency: str(o.currencyCode) ?? 'COP',
    taxIncluded: o.taxesIncluded !== false,
    total: money(o.totalPriceSet),
    shipping: money(o.totalShippingPriceSet),
    note: str(o.note),
    lines: arr(obj(o.lineItems).nodes).map((x) => {
      const l = obj(x)
      return { sku: str(l.sku) ?? '', name: str(l.name) ?? 'Producto', quantity: Math.trunc(num(l.quantity)), lineTotal: money(l.discountedTotalSet) }
    }),
  }
}

/** Pedido de WooCommerce (webhook order.created / order.updated o API REST v3). Precios de línea sin IVA. */
export function fromWoo(payload: unknown): ChannelOrder {
  const o = obj(payload)
  const bill = obj(o.billing)
  const ship = obj(o.shipping)
  const status = String(o.status ?? '').toLowerCase()
  const state: PaymentState =
    status === 'cancelled' || status === 'failed' ? 'CANCELADO'
      : status === 'refunded' ? 'REEMBOLSADO'
        : status === 'processing' || status === 'completed' || Boolean(o.date_paid) ? 'PAGADO'
          : 'PENDIENTE'
  return {
    externalId: String(o.id ?? ''),
    number: `#${str(o.number) ?? String(o.id ?? '')}`,
    state,
    email: str(bill.email),
    customerName: joinName(str(bill.first_name), str(bill.last_name)) || str(bill.company) || joinName(str(ship.first_name), str(ship.last_name)) || 'Cliente tienda en línea',
    phone: str(bill.phone) ?? str(ship.phone),
    address: joinAddr(str(ship.address_1), str(ship.address_2)) ?? joinAddr(str(bill.address_1), str(bill.address_2)),
    city: str(ship.city) ?? str(bill.city),
    currency: str(o.currency) ?? 'COP',
    // En la API de WooCommerce el total de cada línea va sin impuestos (el IVA viene en total_tax).
    taxIncluded: false,
    total: num(o.total),
    shipping: num(o.shipping_total),
    note: str(o.customer_note),
    lines: arr(o.line_items).map((x) => {
      const l = obj(x)
      return { sku: str(l.sku) ?? '', name: str(l.name) ?? 'Producto', quantity: Math.trunc(num(l.quantity)), lineTotal: num(l.total) }
    }),
  }
}

export function parseOrder(platform: Platform, payload: unknown): ChannelOrder {
  return platform === 'SHOPIFY' ? fromShopifyWebhook(payload) : fromWoo(payload)
}

/** Problemas que impiden crear el pedido; vacío = válido. */
export function validateOrder(o: ChannelOrder): string[] {
  const errors: string[] = []
  if (!o.externalId) errors.push('El aviso no trae el número interno del pedido.')
  if (o.currency !== 'COP') errors.push(`El pedido está en ${o.currency}; solo se reciben pedidos en pesos colombianos (COP).`)
  if (!o.lines.length) errors.push('El pedido no tiene productos.')
  o.lines.forEach((l, i) => {
    if (!l.sku) errors.push(`La línea ${i + 1} (${l.name}) no tiene SKU. Asigne en la tienda el mismo SKU del catálogo.`)
    if (!(l.quantity > 0)) errors.push(`La línea ${i + 1} (${l.name}) tiene una cantidad inválida.`)
    if (l.lineTotal < 0) errors.push(`La línea ${i + 1} (${l.name}) tiene un valor negativo.`)
  })
  return errors
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/**
 * Convierte el valor cobrado de una línea a precio sin IVA con la tarifa del producto, como lo guarda el pedido
 * interno: precio unitario, total de la línea e IVA, redondeados a centavos.
 */
export function netLine(lineTotal: number, quantity: number, taxRatePct: number, taxIncluded: boolean) {
  const rate = taxRatePct / 100
  const net = taxIncluded ? lineTotal / (1 + rate) : lineTotal
  const unitPrice = round2(net / quantity)
  const total = round2(unitPrice * quantity)
  return { unitPrice, lineTotal: total, tax: round2(total * rate) }
}

/** Unidades que se publican en la tienda: disponible de la bodega menos el colchón, nunca negativo. */
export function publishedQty(onHand: number, reserved: number, buffer: number): number {
  return Math.max(0, Math.floor(onHand - reserved - Math.max(0, buffer)))
}

/** Acción a tomar con un aviso de un pedido, según exista o no en CarSystem360 y su estado. */
export type OrderAction = 'CREAR' | 'MARCAR_PAGADO' | 'CANCELAR' | 'NADA' | 'IGNORAR'
export function decideAction(o: ChannelOrder, existing: { status: string; paymentStatus: string } | null): OrderAction {
  if (!existing) return o.state === 'CANCELADO' || o.state === 'REEMBOLSADO' ? 'IGNORAR' : 'CREAR'
  if (o.state === 'CANCELADO' || o.state === 'REEMBOLSADO') {
    return ['PENDIENTE', 'CONFIRMADO', 'PREPARACION'].includes(existing.status) ? 'CANCELAR' : 'NADA'
  }
  if (o.state === 'PAGADO' && existing.paymentStatus !== 'PAGADO' && existing.status !== 'CANCELADO') return 'MARCAR_PAGADO'
  return 'NADA'
}

/** Texto corto y seguro de un error para mostrarlo en la bandeja (sin cabeceras ni claves). */
export function shortError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e)
  return m.replace(/(shpat|shpca|shpss|ck|cs)_[A-Za-z0-9]+/g, '$1_***').slice(0, 400)
}
