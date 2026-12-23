import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, serverError } from '@/lib/api'
import { notifyOrderOwners } from '@/lib/avisos-internos'
import { STATUS_LABEL } from '@/lib/logistics'
import { validLatLng } from '@/lib/route-rules'

export const dynamic = 'force-dynamic'

const CLOSED = ['ENTREGADA', 'FALLIDA']

const schema = z.union([
  z.object({ lat: z.number(), lng: z.number() }),
  z.object({ status: z.enum(['PROGRAMADA', 'EN_RUTA', 'ENTREGADA', 'FALLIDA']), incident: optText(300), receivedBy: optText(80) }),
])

/** Corrige la ubicación (mover el pin) o cambia el estado de una entrega (logistics.manage). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('logistics.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const cur = await prisma.delivery.findUnique({ where: { id }, select: { id: true, status: true, lat: true, lng: true, order: { select: { id: true, number: true, status: true } } } })
    if (!cur) return badRequest('La entrega no existe.', 404)

    if ('lat' in d) {
      if (!validLatLng(d.lat, d.lng)) return badRequest('Coordenadas inválidas.')
      if (['ENTREGADA', 'FALLIDA'].includes(cur.status)) return badRequest('La entrega ya está cerrada.', 409)
      await prisma.delivery.update({ where: { id }, data: { lat: d.lat, lng: d.lng, geoSource: 'MANUAL' } })
      await audit(g.user, 'CORREGIR_UBICACION_ENTREGA', 'Delivery', id, { pedido: cur.order.number, antes: [cur.lat, cur.lng], ahora: [d.lat, d.lng] })
      return NextResponse.json({ message: `Ubicación del pedido ${cur.order.number} corregida. Vuelva a optimizar la ruta.` })
    }

    if (d.status === 'FALLIDA' && !d.incident) return badRequest('Indique el motivo de la entrega fallida.')
    if (d.status === 'ENTREGADA' && !d.receivedBy) return badRequest('Indique quién recibió el pedido.')
    if (cur.status === d.status) return NextResponse.json({ message: 'Sin cambios.' })
    if (CLOSED.includes(cur.status)) return badRequest('La entrega ya está cerrada. Actualice la página.', 409)
    // Sin despacho, el stock no ha salido de bodega: entregarlo dejaría las existencias mal.
    if (['EN_RUTA', 'ENTREGADA'].includes(d.status) && ['PENDIENTE', 'CONFIRMADO', 'PREPARACION'].includes(cur.order.status)) return badRequest(`Bodega aún no ha despachado el pedido ${cur.order.number}.`, 409)
    const now = new Date()
    const ok = await prisma.$transaction(async (tx) => {
      const r = await tx.delivery.updateMany({
        where: { id, status: cur.status },
        data: {
          status: d.status,
          ...(d.status === 'EN_RUTA' ? { dispatchedAt: now } : {}),
          ...(d.status === 'ENTREGADA' ? { deliveredAt: now, receivedBy: d.receivedBy ?? null } : {}),
          ...(d.status === 'FALLIDA' ? { incident: d.incident ?? null } : {}),
        },
      })
      if (!r.count) return false
      // Un pedido despachado queda entregado cuando su entrega se confirma.
      if (d.status === 'ENTREGADA') {
        const o = await tx.order.updateMany({ where: { id: cur.order.id, status: 'DESPACHADO' }, data: { status: 'ENTREGADO', deliveredAt: now } })
        if (o.count) await tx.orderStatusHistory.create({ data: { orderId: cur.order.id, fromStatus: 'DESPACHADO', toStatus: 'ENTREGADO', note: `Entrega confirmada. Recibió: ${d.receivedBy}`, userName: g.user.name } })
      }
      return true
    })
    if (!ok) return badRequest('Otra persona ya actualizó esta entrega. Actualice la página.', 409)
    await audit(g.user, 'CAMBIAR_ESTADO_ENTREGA', 'Delivery', id, { pedido: cur.order.number, de: cur.status, a: d.status, motivo: d.incident })
    if (d.status === 'ENTREGADA' || d.status === 'FALLIDA') {
      const done = d.status === 'ENTREGADA'
      await notifyOrderOwners(cur.order.id, {
        type: done ? 'ENTREGA_CONFIRMADA' : 'ENTREGA_FALLIDA', title: `Pedido ${cur.order.number}: ${done ? 'entregado' : 'entrega fallida'}`,
        message: done ? `Recibió: ${d.receivedBy}.` : `Motivo: ${d.incident}. Contacte al cliente para reprogramar.`, link: '/admin/pedidos',
      }, g.user.id)
    }
    return NextResponse.json({ message: `Entrega del pedido ${cur.order.number}: ${STATUS_LABEL[d.status]}.` })
  } catch (e) {
    return serverError('Error actualizando entrega', e)
  }
}
