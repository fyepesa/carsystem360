import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api'
import { colombiaNoon, geocode } from '@/lib/logistics'
import { toMinutes } from '@/lib/route-rules'
import { dayString, hhmm, optNumber } from '../schemas'

export const dynamic = 'force-dynamic'

const schema = z
  .object({
    orderId: reqText('El pedido', 40, 5),
    date: dayString,
    address: reqText('La dirección', 160, 5),
    city: optText(60),
    neighborhood: optText(60),
    windowStart: hhmm('Desde'),
    windowEnd: hhmm('Hasta'),
    weightKg: optNumber('Peso (kg)', 2000),
    volumeM3: optNumber('Volumen (m³)', 20),
    contactPhone: optText(30),
    notes: optText(300),
  })
  .superRefine((d, ctx) => {
    const a = toMinutes(d.windowStart)
    const b = toMinutes(d.windowEnd)
    if (a !== null && b !== null && b <= a) ctx.addIssue({ code: 'custom', message: 'La franja "hasta" debe ser posterior a "desde".', path: ['windowEnd'] })
  })

const OPEN = ['PROGRAMADA', 'EN_RUTA']

/** Programa la entrega de un pedido con dirección georreferenciada (logistics.manage). */
export async function POST(req: Request) {
  const g = await apiGuard('logistics.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const order = await prisma.order.findUnique({
      where: { id: d.orderId },
      select: {
        id: true, number: true, status: true, isHistorical: true,
        customer: { select: { city: true, zone: true, phone: true } },
        deliveries: { where: { status: { in: OPEN } }, select: { id: true } },
      },
    })
    if (!order) return badRequest('El pedido no existe.', 404)
    if (order.isHistorical || ['CANCELADO', 'DEVUELTO', 'ENTREGADO', 'HISTORICO'].includes(order.status)) {
      return badRequest(`El pedido ${order.number} no admite entregas (estado ${order.status}).`, 409)
    }
    if (order.deliveries.length) return badRequest(`El pedido ${order.number} ya tiene una entrega pendiente.`, 409)

    const city = d.city ?? order.customer?.city ?? null
    const neighborhood = d.neighborhood ?? order.customer?.zone ?? null
    const geo = await geocode(d.address, city, neighborhood)
    const created = await prisma.delivery.create({
      data: {
        orderId: order.id,
        status: 'PROGRAMADA',
        scheduledFor: colombiaNoon(d.date),
        address: d.address,
        city,
        neighborhood,
        lat: geo?.point.lat ?? null,
        lng: geo?.point.lng ?? null,
        geoSource: geo?.source ?? null,
        windowStart: d.windowStart ?? null,
        windowEnd: d.windowEnd ?? null,
        weightKg: d.weightKg ?? null,
        volumeM3: d.volumeM3 ?? null,
        contactPhone: d.contactPhone ?? order.customer?.phone ?? null,
        notes: d.notes ?? null,
      },
      select: { id: true },
    })
    await prisma.order.update({ where: { id: order.id }, data: { deliveryAddress: d.address } })
    await audit(g.user, 'PROGRAMAR_ENTREGA', 'Delivery', created.id, { pedido: order.number, fecha: d.date, ubicacion: geo?.source ?? 'SIN_UBICAR' })
    const where =
      geo?.source === 'DIRECCION' ? 'ubicada por la dirección' : geo ? `ubicada en el centro del ${geo.source === 'BARRIO' ? 'barrio' : 'municipio'}: ajuste el pin si hace falta` : 'sin ubicar: arrastre el pin o corrija la dirección'
    return NextResponse.json({ message: `Entrega del pedido ${order.number} programada (${where}).` }, { status: 201 })
  } catch (e) {
    return serverError('Error programando entrega', e)
  }
}
