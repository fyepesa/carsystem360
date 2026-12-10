import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, serverError } from '@/lib/api'
import { FlowError, dispatchOrder } from '@/lib/stock'

export const dynamic = 'force-dynamic'

/** Despacha un pedido: consume las reservas y descuenta el stock real (orders.prepare). */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('orders.prepare')
  if (!g.ok) return g.response
  const { id } = await params

  try {
    const result = await prisma.$transaction((tx) => dispatchOrder(tx, id, g.user))
    await audit(g.user, 'DESPACHAR_PEDIDO', 'Order', result.id, { numero: result.number })
    return NextResponse.json({ message: `Pedido ${result.number} despachado. Stock descontado de bodega.` })
  } catch (e) {
    if (e instanceof FlowError) return badRequest(e.message, e.status)
    return serverError('Error despachando pedido', e)
  }
}
