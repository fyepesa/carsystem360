// Conectores de Shopify (API Admin GraphQL) y WooCommerce (API REST v3).
// Cada conector expone las mismas operaciones; agregar una plataforma es escribir otro conector.
import {
  SHOPIFY_API_VERSION, SHOPIFY_TOPICS, WOO_TOPICS, fromShopifyGraphql, fromWoo,
  type ChannelOrder, type Platform,
} from '@/lib/canales/reglas'
import { resolvesToPrivate } from '@/lib/canales/red'

export interface ExternalVariant {
  productId: string
  variantId: string
  inventoryId: string | null
  sku: string
  price: number
}

export interface LinkRef {
  externalProductId: string
  externalVariantId: string
  externalInventoryId: string | null
}

export interface Connector {
  /** Verifica las credenciales y devuelve el nombre de la tienda. */
  test(): Promise<string>
  /** Suscribe los avisos de pedidos a la URL de CarSystem360; devuelve los temas registrados. */
  registerWebhooks(url: string, secret: string): Promise<string[]>
  listVariants(): Promise<ExternalVariant[]>
  pushStock(link: LinkRef, qty: number): Promise<void>
  pushPrice(link: LinkRef, price: number): Promise<void>
  recentOrders(since: Date): Promise<ChannelOrder[]>
  /** Marca el pedido como enviado en la tienda. */
  fulfill(externalOrderId: string): Promise<void>
}

export type ShopifyCredentials = { accessToken?: string; clientId?: string; clientSecret?: string }
export type WooCredentials = { consumerKey: string; consumerSecret: string }

const TIMEOUT_MS = 20_000
const MAX_PAGES = 40

export class ChannelApiError extends Error {}

async function call(url: string, init: RequestInit): Promise<{ status: number; body: unknown }> {
  if (await resolvesToPrivate(new URL(url).hostname)) throw new ChannelApiError('La dirección de la tienda apunta a una red interna. Use el dominio público de la tienda.')
  let res: Response
  try {
    // Sin seguir redirecciones: llevarían las credenciales (o la consulta) a una dirección distinta de la configurada.
    res = await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' })
  } catch (e) {
    throw new ChannelApiError(`No hubo respuesta de la tienda (${e instanceof Error ? e.name : 'error de red'}).`)
  }
  if (res.status >= 300 && res.status < 400) throw new ChannelApiError('La tienda redirige a otra dirección. Escriba en el canal la dirección final (por ejemplo, con o sin «www»).')
  const text = await res.text()
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text.slice(0, 200)
  }
  if (res.status === 401 || res.status === 403) throw new ChannelApiError(`La tienda rechazó las credenciales (HTTP ${res.status}). Revise la clave y los permisos de la app.`)
  if (res.status >= 400) {
    const msg = typeof body === 'object' && body ? JSON.stringify(body).slice(0, 240) : String(body ?? '')
    throw new ChannelApiError(`La tienda respondió HTTP ${res.status}: ${msg}`)
  }
  return { status: res.status, body }
}

// ───────────── Shopify ─────────────

/**
 * Token de Shopify. Con una app del Dev Dashboard instalada en la tienda propia se pide con el «client credentials
 * grant» (válido 24 horas); con una app personalizada antigua se usa el token fijo shpat_.
 */
export async function shopifyClientToken(storeUrl: string, clientId: string, clientSecret: string): Promise<{ token: string; expiresAt: Date }> {
  const form = new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret })
  const { body } = await call(`${storeUrl}/admin/oauth/access_token`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form.toString(),
  })
  const b = (body ?? {}) as { access_token?: string; expires_in?: number }
  if (!b.access_token) throw new ChannelApiError('Shopify no entregó un token. Verifique que la app esté instalada en esta tienda.')
  return { token: b.access_token, expiresAt: new Date(Date.now() + Math.max(60, (b.expires_in ?? 86399) - 300) * 1000) }
}

const gid = (type: string, id: string) => (id.startsWith('gid://') ? id : `gid://shopify/${type}/${id}`)

export function shopifyConnector(storeUrl: string, getToken: () => Promise<string>): Connector {
  const endpoint = `${storeUrl}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`
  let locationId: string | null = null

  async function gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const token = await getToken()
    const { body } = await call(endpoint, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-shopify-access-token': token }, body: JSON.stringify({ query, variables }),
    })
    const b = body as { data?: T; errors?: { message: string }[] }
    if (b?.errors?.length) throw new ChannelApiError(`Shopify: ${b.errors.map((e) => e.message).join('; ').slice(0, 300)}`)
    if (!b?.data) throw new ChannelApiError('Shopify devolvió una respuesta vacía.')
    return b.data
  }
  const userErrors = (r: { userErrors?: { message: string }[] }) => {
    if (r.userErrors?.length) throw new ChannelApiError(`Shopify: ${r.userErrors.map((e) => e.message).join('; ').slice(0, 300)}`)
  }
  async function location(): Promise<string> {
    if (locationId) return locationId
    const d = await gql<{ locations: { nodes: { id: string }[] } }>('query { locations(first: 1, query: "active:true") { nodes { id } } }')
    const id = d.locations.nodes[0]?.id
    if (!id) throw new ChannelApiError('La tienda de Shopify no tiene una ubicación de inventario activa.')
    locationId = id
    return id
  }

  return {
    async test() {
      const d = await gql<{ shop: { name: string } }>('query { shop { name } }')
      await location()
      return d.shop.name
    },
    async registerWebhooks(url) {
      const done: string[] = []
      for (const topic of SHOPIFY_TOPICS) {
        const d = await gql<{ webhookSubscriptionCreate: { userErrors: { message: string }[] } }>(
          `mutation($topic: WebhookSubscriptionTopic!, $sub: WebhookSubscriptionInput!) {
            webhookSubscriptionCreate(topic: $topic, webhookSubscription: $sub) { webhookSubscription { id } userErrors { message } }
          }`,
          { topic, sub: { uri: url, format: 'JSON' } },
        )
        const errs = d.webhookSubscriptionCreate.userErrors ?? []
        // Si ya existe la suscripción a la misma dirección, Shopify lo informa como error: se toma como registrada.
        if (errs.length && !errs.every((e) => /taken|already|ya existe/i.test(e.message))) userErrors(d.webhookSubscriptionCreate)
        done.push(topic)
      }
      return done
    },
    async listVariants() {
      const out: ExternalVariant[] = []
      let after: string | null = null
      for (let page = 0; page < MAX_PAGES; page++) {
        const d: { productVariants: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: { id: string; sku: string | null; price: string; product: { id: string }; inventoryItem: { id: string } | null }[] } } = await gql(
          `query($after: String) { productVariants(first: 250, after: $after) {
            pageInfo { hasNextPage endCursor } nodes { id sku price product { id } inventoryItem { id } } } }`,
          { after },
        )
        for (const v of d.productVariants.nodes) {
          if (v.sku?.trim()) out.push({ productId: v.product.id, variantId: v.id, inventoryId: v.inventoryItem?.id ?? null, sku: v.sku.trim(), price: Number(v.price) })
        }
        if (!d.productVariants.pageInfo.hasNextPage) break
        after = d.productVariants.pageInfo.endCursor
      }
      return out
    },
    async pushStock(link, qty) {
      if (!link.externalInventoryId) throw new ChannelApiError('La variante no tiene inventario en Shopify (active «Rastrear cantidad»).')
      const d = await gql<{ inventorySetQuantities: { userErrors: { message: string }[] } }>(
        `mutation($input: InventorySetQuantitiesInput!) { inventorySetQuantities(input: $input) { userErrors { message } } }`,
        { input: { name: 'available', reason: 'correction', referenceDocumentUri: 'carsystem360://stock', quantities: [{ inventoryItemId: link.externalInventoryId, locationId: await location(), quantity: qty, changeFromQuantity: null }] } },
      )
      userErrors(d.inventorySetQuantities)
    },
    async pushPrice(link, price) {
      const d = await gql<{ productVariantsBulkUpdate: { userErrors: { message: string }[] } }>(
        `mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) { productVariantsBulkUpdate(productId: $productId, variants: $variants) { userErrors { message } } }`,
        { productId: link.externalProductId, variants: [{ id: link.externalVariantId, price: price.toFixed(2) }] },
      )
      userErrors(d.productVariantsBulkUpdate)
    },
    async recentOrders(since) {
      const d = await gql<{ orders: { nodes: unknown[] } }>(
        `query($q: String!) { orders(first: 50, query: $q, sortKey: UPDATED_AT, reverse: true) { nodes {
          legacyResourceId name email phone note displayFinancialStatus cancelledAt taxesIncluded currencyCode
          totalPriceSet { shopMoney { amount } } totalShippingPriceSet { shopMoney { amount } }
          customer { firstName lastName email phone } shippingAddress { name address1 address2 city phone }
          lineItems(first: 100) { nodes { sku name quantity discountedTotalSet { shopMoney { amount } } } } } } }`,
        { q: `updated_at:>='${since.toISOString()}'` },
      )
      return d.orders.nodes.map(fromShopifyGraphql)
    },
    async fulfill(externalOrderId) {
      const d = await gql<{ order: { fulfillmentOrders: { nodes: { id: string; status: string }[] } } | null }>(
        `query($id: ID!) { order(id: $id) { fulfillmentOrders(first: 10) { nodes { id status } } } }`,
        { id: gid('Order', externalOrderId) },
      )
      const open = (d.order?.fulfillmentOrders.nodes ?? []).filter((f) => ['OPEN', 'IN_PROGRESS'].includes(f.status))
      if (!open.length) return
      const r = await gql<{ fulfillmentCreate: { userErrors: { message: string }[] } }>(
        `mutation($f: FulfillmentInput!) { fulfillmentCreate(fulfillment: $f) { fulfillment { id } userErrors { message } } }`,
        { f: { lineItemsByFulfillmentOrder: open.map((f) => ({ fulfillmentOrderId: f.id })), notifyCustomer: true } },
      )
      userErrors(r.fulfillmentCreate)
    },
  }
}

// ───────────── WooCommerce ─────────────

export function wooConnector(storeUrl: string, cred: WooCredentials): Connector {
  const base = `${storeUrl}/wp-json/wc/v3`
  const auth = `Basic ${Buffer.from(`${cred.consumerKey}:${cred.consumerSecret}`).toString('base64')}`
  const req = (path: string, method = 'GET', body?: unknown) =>
    call(`${base}${path}`, { method, headers: { authorization: auth, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })

  type WooProduct = { id: number; sku?: string; type?: string; price?: string; regular_price?: string }
  const toVariant = (productId: number, p: WooProduct): ExternalVariant | null =>
    p.sku?.trim() ? { productId: String(productId), variantId: String(p.id), inventoryId: null, sku: p.sku.trim(), price: Number(p.regular_price || p.price || 0) } : null
  const itemPath = (l: LinkRef) => (l.externalProductId === l.externalVariantId ? `/products/${l.externalProductId}` : `/products/${l.externalProductId}/variations/${l.externalVariantId}`)

  return {
    async test() {
      await req('/products?per_page=1')
      const { body } = await req('/settings/general/woocommerce_currency').catch(() => ({ body: null }))
      const currency = (body as { value?: string } | null)?.value
      if (currency && currency !== 'COP') throw new ChannelApiError(`La tienda vende en ${currency}; CarSystem360 recibe pedidos en COP.`)
      return new URL(storeUrl).host
    },
    async registerWebhooks(url, secret) {
      const { body } = await req('/webhooks?per_page=100')
      const existing = Array.isArray(body) ? (body as { id: number; topic: string; delivery_url: string }[]) : []
      const done: string[] = []
      for (const topic of WOO_TOPICS) {
        const same = existing.find((w) => w.topic === topic && w.delivery_url === url)
        // El secreto se actualiza siempre: es el que CarSystem360 tiene guardado para verificar la firma.
        if (same) await req(`/webhooks/${same.id}`, 'PUT', { secret, status: 'active' })
        else await req('/webhooks', 'POST', { name: `CarSystem360 ${topic}`, topic, delivery_url: url, secret, status: 'active' })
        done.push(topic)
      }
      return done
    },
    async listVariants() {
      const out: ExternalVariant[] = []
      for (let page = 1; page <= MAX_PAGES; page++) {
        const { body } = await req(`/products?per_page=100&page=${page}&status=any`)
        const list = Array.isArray(body) ? (body as WooProduct[]) : []
        for (const p of list) {
          if (p.type === 'variable') {
            for (let vp = 1; vp <= MAX_PAGES; vp++) {
              const { body: vb } = await req(`/products/${p.id}/variations?per_page=100&page=${vp}`)
              const vars = Array.isArray(vb) ? (vb as WooProduct[]) : []
              vars.forEach((v) => { const x = toVariant(p.id, v); if (x) out.push(x) })
              if (vars.length < 100) break
            }
          } else {
            const x = toVariant(p.id, p)
            if (x) out.push(x)
          }
        }
        if (list.length < 100) break
      }
      return out
    },
    async pushStock(link, qty) {
      await req(itemPath(link), 'PUT', { manage_stock: true, stock_quantity: qty })
    },
    async pushPrice(link, price) {
      await req(itemPath(link), 'PUT', { regular_price: price.toFixed(2) })
    },
    async recentOrders(since) {
      const { body } = await req(`/orders?per_page=50&orderby=modified&order=desc&modified_after=${encodeURIComponent(since.toISOString())}`)
      return (Array.isArray(body) ? body : []).map(fromWoo)
    },
    async fulfill(externalOrderId) {
      await req(`/orders/${encodeURIComponent(externalOrderId)}`, 'PUT', { status: 'completed' })
    },
  }
}

export type AnyCredentials = ShopifyCredentials | WooCredentials
export const hasCredentials = (platform: Platform, c: AnyCredentials | null): boolean => {
  if (!c) return false
  if (platform === 'SHOPIFY') {
    const s = c as ShopifyCredentials
    return Boolean(s.accessToken || (s.clientId && s.clientSecret))
  }
  const w = c as WooCredentials
  return Boolean(w.consumerKey && w.consumerSecret)
}
