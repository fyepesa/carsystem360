import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, serverError } from '@/lib/api'
import { ORDER_SETTABLE } from '@/lib/catalogs'

export const dynamic = 'force-dynamic'

const schema = z.object({
  status: z.enum(ORDER_SETTABLE, { error: 'Seleccione un estado válido.' }),
  note: optText(300),
})

// Transiciones permitidas por esta acción (el despacho y la cancelación tienen acciones propias).
const ALLOWED: Record<string, string[]> = {
  PENDIENTE: ['CONFIRMADO', 'PREPARACION'],
  CONFIRMADO: ['PENDIENTE', 'PREPARACION'],
  PREPARACION: ['CONFIRMADO'],
  DESPACHADO: ['ENTREGADO'],
}

/** Cambia el estado de un pedido (orders.manage). No afecta inventario (eso lo hacen despachar/cancelar). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('orders.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const o = await prisma.order.findUnique({ where: { id }, select: { id: true, number: true, status: true, isHistorical: true } })
    if (!o) return badRequest('El pedido no existe.', 404)
    if (o.isHistorical) return badRequest('Los pedidos históricos no se pueden modificar.', 409)
    if (o.status === d.status) return badRequest('El pedido ya está en ese estado.')
    const allowed = ALLOWED[o.status] ?? []
    if (!allowed.includes(d.status)) return badRequest(`No se permite pasar de ${o.status} a ${d.status} desde aquí. Use Despachar o Cancelar según corresponda.`, 409)

    // Cambio condicionado al estado leído: si otro usuario despachó o canceló el pedido entretanto, no se pisa.
    const changed = await prisma.$transaction(async (tx) => {
      const r = await tx.order.updateMany({ where: { id, status: o.status, isHistorical: false }, data: { status: d.status as never, ...(d.status === 'ENTREGADO' ? { deliveredAt: new Date() } : {}) } })
      if (r.count === 0) return false
      await tx.orderStatusHistory.create({ data: { orderId: id, fromStatus: o.status as never, toStatus: d.status as never, note: d.note ?? null, userName: g.user.name } })
      return true
    })
    if (!changed) return badRequest('Otro usuario cambió el estado del pedido. Actualice la página e intente de nuevo.', 409)
    await audit(g.user, 'CAMBIAR_ESTADO_PEDIDO', 'Order', id, { numero: o.number, de: o.status, a: d.status })
    return NextResponse.json({ message: `Pedido ${o.number} ahora está ${d.status}.` })
  } catch (e) {
    return serverError('Error cambiando estado de pedido', e)
  }
}
