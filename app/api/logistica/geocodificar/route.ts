import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { serverError } from '@/lib/api'
import { geocode } from '@/lib/logistics'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const LOTE = 15

/**
 * Completa las coordenadas de las entregas abiertas que no tienen ubicación (logistics.manage).
 * Va de a 15 por clic para respetar el límite de Nominatim (1 consulta por segundo). Usa la dirección
 * de la entrega, o la del cliente (municipio y barrio) si la entrega no la trae.
 */
export async function POST() {
  const g = await apiGuard('logistics.manage')
  if (!g.ok) return g.response
  try {
    const pending = await prisma.delivery.findMany({
      where: { OR: [{ lat: null }, { lng: null }], status: { in: ['PROGRAMADA', 'EN_RUTA'] } },
      take: LOTE,
      select: { id: true, address: true, city: true, neighborhood: true, order: { select: { deliveryAddress: true, customer: { select: { address: true, city: true, zone: true } } } } },
    })
    let ok = 0
    for (const p of pending) {
      const city = p.city ?? p.order.customer?.city ?? null
      const barrio = p.neighborhood ?? p.order.customer?.zone ?? null
      const geo = await geocode(p.address ?? p.order.deliveryAddress ?? p.order.customer?.address, city, barrio)
      if (!geo) continue
      await prisma.delivery.update({ where: { id: p.id }, data: { lat: geo.point.lat, lng: geo.point.lng, geoSource: geo.source, city, neighborhood: barrio } })
      ok++
    }
    const left = await prisma.delivery.count({ where: { OR: [{ lat: null }, { lng: null }], status: { in: ['PROGRAMADA', 'EN_RUTA'] } } })
    await audit(g.user, 'COMPLETAR_COORDENADAS', 'Delivery', undefined, { revisadas: pending.length, ubicadas: ok, pendientes: left })
    return NextResponse.json({ message: pending.length ? `${ok} de ${pending.length} entrega(s) ubicadas.${left ? ` Faltan ${left}: vuelva a pulsar o corrija municipio y barrio.` : ''}` : 'Todas las entregas abiertas ya tienen ubicación.' })
  } catch (e) {
    return serverError('Error completando coordenadas', e)
  }
}
