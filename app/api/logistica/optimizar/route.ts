import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, serverError } from '@/lib/api'
import { ROUTE_SHIFTS } from '@/lib/catalogs'
import { colombiaAt, colombiaDayRange, getCapacity, getDepot, optimize } from '@/lib/logistics'
import { SHIFT_HOURS, thinLine, toMinutes, type Stop } from '@/lib/route-rules'
import { dayString, optNumber } from '../schemas'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const schema = z.object({
  date: dayString,
  shift: z.enum(ROUTE_SHIFTS, { error: 'Seleccione la jornada.' }),
  courier: optText(80),
  capacityKg: optNumber('Capacidad (kg)', 20000),
})

/** Peso y volumen estimados cuando la entrega no los trae: 2 kg y 0,01 m³ por unidad. */
const KG_PER_UNIT = 2
const M3_PER_UNIT = 0.01

/**
 * Calcula el mejor orden de entregas de un día y jornada (logistics.manage) y lo guarda como ruta.
 * Usa OpenRouteService si hay ORS_API_KEY; si no, el cálculo local con franjas y capacidad.
 */
export async function POST(req: Request) {
  const g = await apiGuard('logistics.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const { from, to } = colombiaDayRange(d.date)
    const routeName = `Ruta optimizada ${d.shift.toLowerCase()}`
    let route = await prisma.deliveryRoute.findFirst({ where: { date: { gte: from, lt: to }, shift: d.shift, name: routeName }, select: { id: true } })

    const deliveries = await prisma.delivery.findMany({
      where: {
        scheduledFor: { gte: from, lt: to },
        status: { in: ['PROGRAMADA', 'EN_RUTA'] },
        OR: [{ routeId: null }, ...(route ? [{ routeId: route.id }] : [])],
      },
      select: {
        id: true, routeId: true, lat: true, lng: true, windowStart: true, windowEnd: true, weightKg: true, volumeM3: true,
        order: { select: { number: true, customer: { select: { type: true } }, items: { select: { quantity: true } } } },
      },
    })
    if (!deliveries.length) return badRequest('No hay entregas pendientes sin ruta para ese día y jornada.', 404)

    const hours = SHIFT_HOURS[d.shift]
    const [depot, cap] = await Promise.all([getDepot(), getCapacity()])
    const capacityKg = d.capacityKg ?? cap.kg
    const noGeo = deliveries.filter((x) => x.lat === null || x.lng === null)
    // Las franjas que no tocan esta jornada se dejan para la otra, sin marcarlas como problema.
    const stops: Stop[] = deliveries
      .filter((x) => x.lat !== null && x.lng !== null)
      .filter((x) => {
        const ws = toMinutes(x.windowStart)
        const we = toMinutes(x.windowEnd)
        // Debe quedar al menos media hora de su franja dentro de la jornada.
        return Math.min(we ?? hours.end, hours.end) - Math.max(ws ?? hours.start, hours.start) >= 30
      })
      .map((x) => {
        const units = x.order.items.reduce((a, i) => a + i.quantity, 0) || 1
        return {
          id: x.id,
          lat: x.lat as number,
          lng: x.lng as number,
          windowStart: toMinutes(x.windowStart),
          windowEnd: toMinutes(x.windowEnd),
          weightKg: x.weightKg !== null ? Number(x.weightKg) : units * KG_PER_UNIT,
          volumeM3: x.volumeM3 !== null ? Number(x.volumeM3) : units * M3_PER_UNIT,
          priority: x.order.customer?.type === 'TALLER' ? 1 : 0,
        }
      })
    if (!stops.length) return badRequest(noGeo.length ? 'Las entregas de ese día no tienen ubicación: complete las coordenadas primero.' : `Ninguna entrega tiene franja en la jornada de la ${d.shift.toLowerCase()}.`, 409)

    const plan = await optimize({ depot, stops, shiftStart: hours.start, shiftEnd: hours.end, capacityKg, capacityM3: cap.m3 })
    const geometry = plan.geometry.length ? plan.geometry : [depot, ...plan.stops.map((s) => stops.find((x) => x.id === s.id)!), depot]

    const routeData = {
      departure: depot.direccion ? `${depot.nombre} (${depot.direccion})`.slice(0, 120) : depot.nombre,
      departureLat: depot.lat,
      departureLng: depot.lng,
      vehicleCapacityKg: capacityKg,
      vehicleCapacityM3: cap.m3,
      distanceKm: plan.distanceKm,
      durationMin: plan.durationMin,
      optimizer: plan.optimizer,
      optimizedAt: new Date(),
      routeGeometry: JSON.stringify(thinLine(geometry).map((p) => [Math.round(p.lat * 1e5) / 1e5, Math.round(p.lng * 1e5) / 1e5])),
      aiNotes: null,
      ...(d.courier ? { courier: d.courier } : {}),
    }
    const assignedIds = new Set(plan.stops.map((s) => s.id))
    // También se sueltan las que estaban en esta ruta y ya no aplican (sin ubicación o franja de otra jornada).
    const candidateIds = [...new Set([...stops.map((s) => s.id), ...(route ? deliveries.filter((x) => x.routeId === route!.id).map((x) => x.id) : [])])]
    await prisma.$transaction(async (tx) => {
      if (!route) route = await tx.deliveryRoute.create({ data: { name: routeName, date: new Date(`${d.date}T17:00:00.000Z`), shift: d.shift, status: 'PROGRAMADA', ...routeData }, select: { id: true } })
      else await tx.deliveryRoute.update({ where: { id: route.id }, data: routeData })
      for (const s of plan.stops) {
        await tx.delivery.update({ where: { id: s.id }, data: { routeId: route.id, stopOrder: s.seq, etaAt: colombiaAt(d.date, s.etaMin), courier: d.courier ?? undefined } })
      }
      const left = candidateIds.filter((id) => !assignedIds.has(id))
      if (left.length) await tx.delivery.updateMany({ where: { id: { in: left } }, data: { routeId: null, stopOrder: null, etaAt: null } })
    })

    await audit(g.user, 'OPTIMIZAR_RUTA', 'DeliveryRoute', route!.id, {
      fecha: d.date, jornada: d.shift, optimizador: plan.optimizer, paradas: plan.stops.length, sinAsignar: plan.unassigned.length, km: plan.distanceKm,
    })
    const parts = [`Ruta de la ${d.shift.toLowerCase()} lista: ${plan.stops.length} parada(s), ${plan.distanceKm} km, unos ${plan.durationMin} min (${plan.optimizer}).`]
    if (plan.unassigned.length) parts.push(`${plan.unassigned.length} entrega(s) sin asignar: ${[...new Set(plan.unassigned.map((u) => u.reason))].join(' ')}`)
    if (noGeo.length) parts.push(`${noGeo.length} entrega(s) sin ubicación quedaron fuera.`)
    if (plan.warning) parts.push(plan.warning)
    return NextResponse.json({
      message: parts.join(' '),
      routeId: route!.id,
      unassigned: plan.unassigned,
    })
  } catch (e) {
    return serverError('Error optimizando la ruta', e)
  }
}
