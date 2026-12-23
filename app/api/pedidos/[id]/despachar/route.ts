import { after, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, readJson, serverError } from '@/lib/api'
import { notifyOrderOwners, notifyPermission } from '@/lib/avisos-internos'
import { FlowError, dispatchOrder } from '@/lib/stock'
import { notifyDispatch } from '@/lib/canales/servicio'

export const dynamic = 'force-dynamic'

/** Despacha un pedido: consume las reservas y descuenta el stock real (orders.prepare). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('orders.prepare')
  if (!g.ok) return g.response
  const { id } = await params

  try {
    // Bodega de despacho opcional: por defecto, la que reservó el pedido.
    const raw = (await readJson(req)) as { warehouseId?: unknown } | null
    const warehouseId = typeof raw?.warehouseId === 'string' && raw.warehouseId.trim() ? raw.warehouseId.trim() : null
    const result = await prisma.$transaction((tx) => dispatchOrder(tx, id, g.user, warehouseId))
    // Si el pedido vino de una tienda en línea, se marca enviado allá y se publica el stock nuevo (después de responder).
    after(() => notifyDispatch(result.id))
    await audit(g.user, 'DESPACHAR_PEDIDO', 'Order', result.id, { numero: result.number, bodega: result.warehouse })
    const direct = await prisma.order.findUnique({ where: { id: result.id }, select: { isDirectSale: true } })
    const aviso = { type: 'PEDIDO_DESPACHADO', title: `Pedido ${result.number} despachado`, message: `Salió de ${result.warehouse}.` }
    if (!direct?.isDirectSale) await notifyPermission('logistics.manage', { ...aviso, message: `${aviso.message} Programe la entrega.`, link: '/admin/logistica?vista=mapa' }, g.user.id)
    await notifyOrderOwners(result.id, { ...aviso, link: '/admin/pedidos' }, g.user.id)
    return NextResponse.json({ message: `Pedido ${result.number} despachado. Stock descontado de ${result.warehouse}.` })
  } catch (e) {
    if (e instanceof FlowError) return badRequest(e.message, e.status)
    return serverError('Error despachando pedido', e)
  }
}
