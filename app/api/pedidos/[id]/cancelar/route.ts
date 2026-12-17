import { after, NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, reqText, serverError } from '@/lib/api'
import { FlowError, cancelOrder } from '@/lib/stock'
import { syncProductsOfOrder } from '@/lib/canales/servicio'

export const dynamic = 'force-dynamic'

const schema = z.object({ reason: reqText('El motivo', 300, 3) })

/** Cancela un pedido no despachado y libera las reservas de stock (orders.cancel). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('orders.cancel')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const result = await prisma.$transaction((tx) => cancelOrder(tx, id, d.reason, g.user))
    // Las unidades liberadas vuelven a publicarse en las tiendas conectadas.
    after(() => syncProductsOfOrder(result.id).catch(() => undefined))
    await audit(g.user, 'CANCELAR_PEDIDO', 'Order', result.id, { numero: result.number, motivo: d.reason })
    return NextResponse.json({ message: `Pedido ${result.number} cancelado y reservas liberadas.` })
  } catch (e) {
    if (e instanceof FlowError) return badRequest(e.message, e.status)
    return serverError('Error cancelando pedido', e)
  }
}
