import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, serverError } from '@/lib/api'
import { colombiaDayRange, explainRoute } from '@/lib/logistics'
import type { StopSummary } from '@/lib/route-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const hm = (d: Date | null) => (d ? new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false }).format(d) : '—')

/**
 * Explica la ruta ya optimizada para el conductor (logistics.view).
 * La IA solo recibe tipo de cliente, barrio, municipio, franja, hora y peso: sin nombres, teléfonos, direcciones ni números de pedido.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('logistics.view')
  if (!g.ok) return g.response
  const { id } = await params

  try {
    const route = await prisma.deliveryRoute.findUnique({
      where: { id },
      select: {
        id: true, date: true, shift: true, optimizer: true, distanceKm: true, durationMin: true, vehicleCapacityKg: true,
        deliveries: {
          where: { stopOrder: { not: null } },
          orderBy: { stopOrder: 'asc' },
          select: { stopOrder: true, neighborhood: true, city: true, windowStart: true, windowEnd: true, etaAt: true, weightKg: true, order: { select: { customer: { select: { type: true } }, items: { select: { quantity: true } } } } },
        },
      },
    })
    if (!route || !route.optimizer) return badRequest('Primero optimice la ruta.', 404)
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(route.date)
    const { from, to } = colombiaDayRange(day)
    const left = await prisma.delivery.findMany({
      where: { scheduledFor: { gte: from, lt: to }, status: 'PROGRAMADA', routeId: null },
      select: { neighborhood: true, city: true, order: { select: { customer: { select: { type: true } } } } },
    })

    const paradas: StopSummary[] = route.deliveries.map((d) => {
      const eta = d.etaAt
      const ws = d.windowStart ?? 'sin franja'
      const units = d.order.items.reduce((a, i) => a + i.quantity, 0) || 1
      return {
        seq: d.stopOrder ?? 0,
        tipo: d.order.customer?.type === 'TALLER' ? 'Empresa' : 'Particular',
        barrio: d.neighborhood ?? 'barrio sin registrar',
        municipio: d.city ?? 'municipio sin registrar',
        franja: d.windowStart || d.windowEnd ? `${ws}–${d.windowEnd ?? 'fin de jornada'}` : 'sin franja',
        llegada: hm(eta),
        esperaMin: 0,
        pesoKg: d.weightKg !== null ? Number(d.weightKg) : units * 2,
      }
    })
    const brief = {
      fecha: day,
      jornada: route.shift,
      optimizador: route.optimizer,
      distanciaKm: route.distanceKm ?? 0,
      duracionMin: route.durationMin ?? 0,
      capacidadKg: Number(route.vehicleCapacityKg ?? 0),
      paradas,
      sinAsignar: left.map((l) => ({ tipo: l.order.customer?.type === 'TALLER' ? 'Empresa' : 'Particular', barrio: l.neighborhood ?? l.city ?? 'sin barrio', motivo: 'quedó por fuera de la ruta (capacidad, franja u otra jornada)' })),
    }
    const out = await explainRoute(brief)
    const note = `${out.text}\n\n— ${out.provider}, ${hm(new Date())}`
    await prisma.deliveryRoute.update({ where: { id }, data: { aiNotes: note } })
    await audit(g.user, 'EXPLICAR_RUTA_IA', 'DeliveryRoute', id, { proveedor: out.provider, paradas: paradas.length })
    return NextResponse.json({ message: `Explicación lista (${out.provider}).`, text: out.text, provider: out.provider })
  } catch (e) {
    return serverError('Error explicando la ruta', e)
  }
}
