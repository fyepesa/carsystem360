import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { cronOk } from '@/lib/cron'
import { serverError } from '@/lib/api'
import { pullOrders, syncChannel } from '@/lib/canales/servicio'
import { shortError } from '@/lib/canales/reglas'
import { forEachCompany } from '@/lib/plataforma/por-empresa'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/**
 * Conciliación programada (vercel.json → schedules): trae los pedidos que no llegaron por aviso (WooCommerce no
 * reintenta) y publica el stock que cambió. Sin canales activos no hace nada.
 */
export async function GET(req: Request) {
  if (!cronOk(req)) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })
  try {
    // Multiempresa: cada empresa activa con Ventas y pedidos concilia sus propias tiendas.
    const empresas = await forEachCompany(async () => {
      const channels = await prisma.salesChannel.findMany({ where: { status: 'ACTIVO', credentials: { not: null } }, select: { id: true, code: true } })
      const out: Record<string, unknown> = {}
      for (const c of channels) {
        try {
          const pedidos = await pullOrders(c.id)
          const stock = await syncChannel(c.id)
          out[c.code] = { pedidos: { ...pedidos, errores: pedidos.errores.length }, stock }
        } catch (e) {
          out[c.code] = { error: shortError(e) }
        }
      }
      return { canales: channels.length, resultado: out }
    }, 'orders')
    return NextResponse.json({ empresas })
  } catch (e) {
    return serverError('Error en la conciliación programada de canales', e)
  }
}
