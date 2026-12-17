import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, serverError, withCodeRetry } from '@/lib/api'
import { encrypt, hint, randomSecret } from '@/lib/canales/cifrado'
import { normalizeStoreUrl, platformLabel } from '@/lib/canales/reglas'
import { channelFields } from './form'

export const dynamic = 'force-dynamic'

const schema = z.object({ platform: z.enum(['SHOPIFY', 'WOOCOMMERCE'], { error: 'Plataforma no soportada.' }), ...channelFields })

/** Conecta una tienda en línea (channels.manage). Las credenciales se guardan cifradas. */
export async function POST(req: Request) {
  const g = await apiGuard('channels.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  if (!d.name || d.name.length < 2) return badRequest('Escriba un nombre para el canal.')
  const storeUrl = d.storeUrl ? normalizeStoreUrl(d.storeUrl) : null
  if (!storeUrl) return badRequest('La dirección de la tienda no es válida. Use https://, por ejemplo https://mitienda.myshopify.com.')

  let credentials: Record<string, string>
  let webhookSecret: string
  let credHint: string
  if (d.platform === 'SHOPIFY') {
    if (!/\.myshopify\.com$/.test(new URL(storeUrl).hostname)) return badRequest('Para Shopify use la dirección de administración: https://<tienda>.myshopify.com.')
    if (d.accessToken) credentials = { accessToken: d.accessToken }
    else if (d.clientId && d.clientSecret) credentials = { clientId: d.clientId, clientSecret: d.clientSecret }
    else return badRequest('Escriba el token de acceso de la app, o el Client ID y el Client secret.')
    const sec = d.webhookSecret ?? d.clientSecret
    if (!sec) return badRequest('Escriba el secreto de la app (con él Shopify firma los avisos).')
    webhookSecret = sec
    credHint = hint(d.accessToken ?? d.clientSecret!)
  } else {
    if (!d.consumerKey || !d.consumerSecret) return badRequest('Escriba la Consumer key y la Consumer secret de la API de WooCommerce.')
    credentials = { consumerKey: d.consumerKey, consumerSecret: d.consumerSecret }
    webhookSecret = randomSecret()
    credHint = hint(d.consumerKey)
  }
  if (d.warehouseId && !(await prisma.warehouse.findFirst({ where: { id: d.warehouseId, active: true }, select: { id: true } }))) return badRequest('La bodega no existe o está inactiva.')

  try {
    const ch = await withCodeRetry(async () => {
      const n = await prisma.salesChannel.count()
      return prisma.salesChannel.create({
        data: {
          code: `CANAL-${String(n + 1).padStart(2, '0')}`, name: d.name!, platform: d.platform, storeUrl,
          warehouseId: d.warehouseId ?? null, stockBuffer: d.stockBuffer ?? 0, syncPrices: d.syncPrices ?? true, pricesIncludeTax: d.pricesIncludeTax ?? true,
          credentials: encrypt(JSON.stringify(credentials)), webhookSecret: encrypt(webhookSecret), credentialHint: credHint,
        },
        select: { id: true, code: true },
      })
    })
    await audit(g.user, 'CREAR_CANAL', 'SalesChannel', ch.id, { codigo: ch.code, plataforma: d.platform, tienda: storeUrl })
    return NextResponse.json({ message: `Canal ${ch.code} (${platformLabel(d.platform)}) creado. Ahora pruebe la conexión y registre los avisos.` }, { status: 201 })
  } catch (e) {
    return serverError('Error creando canal', e)
  }
}
