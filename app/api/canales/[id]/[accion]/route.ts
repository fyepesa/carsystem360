import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, serverError } from '@/lib/api'
import { decrypt } from '@/lib/canales/cifrado'
import { ChannelApiError } from '@/lib/canales/conectores'
import { ChannelError, connectorFor, linkProducts, pullOrders, syncChannel, webhookUrl } from '@/lib/canales/servicio'
import { publicBase } from '@/lib/marketing'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const ACTIONS = {
  probar: 'channels.manage',
  webhooks: 'channels.manage',
  vincular: 'channels.manage',
  sincronizar: 'channels.operate',
  traer: 'channels.operate',
} as const

/** Acciones sobre un canal: probar conexión, registrar avisos, vincular productos, publicar stock y traer pedidos. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string; accion: string }> }) {
  const { id, accion } = await params
  if (!(accion in ACTIONS)) return badRequest('Acción no válida.', 404)
  const g = await apiGuard(ACTIONS[accion as keyof typeof ACTIONS])
  if (!g.ok) return g.response
  try {
    const ch = await prisma.salesChannel.findUnique({ where: { id } })
    if (!ch) return badRequest('El canal no existe.', 404)
    let message: string
    let details: Record<string, unknown> = {}
    switch (accion) {
      case 'probar': {
        const name = await connectorFor(ch).test()
        message = `Conexión correcta con «${name}».`
        break
      }
      case 'webhooks': {
        if (!ch.webhookSecret) return badRequest('El canal no tiene secreto de avisos.')
        const url = webhookUrl(ch.id, await publicBase())
        if (!url.startsWith('https://')) return badRequest(`La dirección pública de CarSystem360 no es https (${url}). Configure NEXTAUTH_URL.`)
        const topics = await connectorFor(ch).registerWebhooks(url, decrypt(ch.webhookSecret))
        message = `Avisos registrados en la tienda (${topics.join(', ')}). Los pedidos nuevos llegarán a Pedidos › Canales.`
        details = { url, topics }
        break
      }
      case 'vincular': {
        const r = await linkProducts(ch.id)
        message = `${r.linked} producto(s) vinculados por SKU de ${r.variants} variante(s) en la tienda.` +
          (r.unmatchedCount ? ` ${r.unmatchedCount} SKU de la tienda no existen en el catálogo (p. ej. ${r.unmatched.slice(0, 5).join(', ')}).` : '') +
          (r.duplicated.length ? ` SKU repetidos en la tienda, se tomó el primero: ${r.duplicated.join(', ')}.` : '')
        details = r
        break
      }
      case 'sincronizar': {
        const r = await syncChannel(ch.id, { force: true })
        message = `Stock${ch.syncPrices ? ' y precios' : ''} publicados: ${r.pushed} producto(s) actualizados, ${r.errors} con error.`
        details = r
        break
      }
      default: {
        const r = await pullOrders(ch.id)
        message = `${r.total} pedido(s) revisados: ${r.creados} nuevos, ${r.actualizados} actualizados, ${r.sinCambios} sin cambios, ${r.errores.length} con error.` + (r.errores.length ? ` ${r.errores.slice(0, 3).join(' · ')}` : '')
        details = { ...r, errores: r.errores.length }
      }
    }
    await audit(g.user, `CANAL_${accion.toUpperCase()}`, 'SalesChannel', ch.id, { codigo: ch.code, ...details })
    return NextResponse.json({ message })
  } catch (e) {
    if (e instanceof ChannelApiError || e instanceof ChannelError) return badRequest(e.message, 502)
    if (e instanceof Error && /credencial/i.test(e.message)) return badRequest(e.message, 409)
    return serverError(`Error en la acción ${accion} del canal`, e)
  }
}
