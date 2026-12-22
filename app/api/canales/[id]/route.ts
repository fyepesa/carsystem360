import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'
import { encrypt, hint, randomSecret } from '@/lib/canales/cifrado'
import { readCredentials } from '@/lib/canales/servicio'
import { isShopifyAdminUrl, normalizeStoreUrl } from '@/lib/canales/reglas'
import { channelFields } from '../form'

export const dynamic = 'force-dynamic'

const schema = z.object(channelFields)

/** Edita un canal: datos generales, activo/inactivo y, si se escriben, credenciales nuevas (channels.manage). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('channels.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  try {
    const ch = await prisma.salesChannel.findUnique({ where: { id } })
    if (!ch) return badRequest('El canal no existe.', 404)
    const data: Record<string, unknown> = {}
    if (d.name) data.name = d.name
    if (d.status) data.status = d.status
    if (d.stockBuffer !== undefined) data.stockBuffer = d.stockBuffer
    if (d.syncPrices !== undefined) data.syncPrices = d.syncPrices
    if (d.pricesIncludeTax !== undefined) data.pricesIncludeTax = d.pricesIncludeTax
    if (d.warehouseId !== undefined) {
      if (!(await prisma.warehouse.findFirst({ where: { id: d.warehouseId, active: true }, select: { id: true } }))) return badRequest('La bodega no existe o está inactiva.')
      data.warehouseId = d.warehouseId
    }
    if (d.storeUrl) {
      const url = normalizeStoreUrl(d.storeUrl)
      if (!url) return badRequest('La dirección de la tienda no es válida.')
      if (ch.platform === 'SHOPIFY' && !isShopifyAdminUrl(url)) return badRequest('Para Shopify use la dirección de administración: https://<tienda>.myshopify.com.')
      if (new URL(url).host !== new URL(ch.storeUrl).host) {
        // Las claves guardadas nunca se envían a otra tienda: si cambia el dominio hay que escribirlas de nuevo.
        const nuevas = ch.platform === 'SHOPIFY' ? d.accessToken || (d.clientId && d.clientSecret) : d.consumerKey && d.consumerSecret
        if (!nuevas) return badRequest('Al cambiar el dominio de la tienda escriba también sus credenciales.')
        if (ch.platform !== 'SHOPIFY') data.webhookSecret = encrypt(randomSecret())
      }
      data.storeUrl = url
    }
    let credChanged = false
    if (ch.platform === 'SHOPIFY') {
      const cur = (readCredentials(ch) ?? {}) as Record<string, string>
      if (d.accessToken) { data.credentials = encrypt(JSON.stringify({ accessToken: d.accessToken })); data.credentialHint = hint(d.accessToken); credChanged = true }
      else if (d.clientId || d.clientSecret) {
        const next = { clientId: d.clientId ?? cur.clientId, clientSecret: d.clientSecret ?? cur.clientSecret }
        if (!next.clientId || !next.clientSecret) return badRequest('Escriba el Client ID y el Client secret.')
        data.credentials = encrypt(JSON.stringify(next)); data.credentialHint = hint(next.clientSecret); credChanged = true
        if (d.clientSecret && !d.webhookSecret) data.webhookSecret = encrypt(d.clientSecret)
      }
      if (d.webhookSecret) data.webhookSecret = encrypt(d.webhookSecret)
      if (credChanged) { data.accessToken = null; data.tokenExpiresAt = null }
    } else if (d.consumerKey || d.consumerSecret) {
      if (!d.consumerKey || !d.consumerSecret) return badRequest('Escriba la Consumer key y la Consumer secret.')
      data.credentials = encrypt(JSON.stringify({ consumerKey: d.consumerKey, consumerSecret: d.consumerSecret })); data.credentialHint = hint(d.consumerKey); credChanged = true
    }
    if (!Object.keys(data).length) return badRequest('No hay cambios para guardar.')
    await prisma.salesChannel.update({ where: { id }, data })
    await audit(g.user, credChanged || d.webhookSecret ? 'CAMBIAR_CREDENCIALES_CANAL' : 'EDITAR_CANAL', 'SalesChannel', id, { codigo: ch.code, campos: Object.keys(data).filter((k) => !['credentials', 'webhookSecret', 'accessToken'].includes(k)) })
    return NextResponse.json({ message: `Canal ${ch.code} actualizado.` })
  } catch (e) {
    return serverError('Error editando canal', e)
  }
}
