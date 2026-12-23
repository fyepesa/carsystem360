import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, reqText, serverError } from '@/lib/api'

export const dynamic = 'force-dynamic'

const schema = z.object({ reason: reqText('El motivo', 300, 3) })

/** Cancela una orden de compra que aún no se ha recibido (purchasing.manage). No afecta inventario. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('purchasing.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response

  try {
    const po = await prisma.purchaseOrder.findUnique({ where: { id }, select: { id: true, number: true, status: true, notes: true, items: { select: { quantityReceived: true } } } })
    if (!po) return badRequest('La orden de compra no existe.', 404)
    if (!['BORRADOR', 'ENVIADA'].includes(po.status)) return badRequest(`No se puede cancelar una orden en estado ${po.status}.`, 409)
    if (po.items.some((i) => i.quantityReceived > 0)) return badRequest(`La orden ${po.number} ya tiene mercancía recibida. Ciérrela con lo recibido desde Recibir.`, 409)
    const notes = [po.notes, `Cancelada: ${body.data.reason}`].filter(Boolean).join(' · ')
    // Solo si nadie la recibió entretanto.
    const r = await prisma.purchaseOrder.updateMany({ where: { id, status: { in: ['BORRADOR', 'ENVIADA'] }, items: { none: { quantityReceived: { gt: 0 } } } }, data: { status: 'CANCELADA', notes } })
    if (!r.count) return badRequest('La orden cambió. Actualice la página e intente de nuevo.', 409)
    await audit(g.user, 'CANCELAR_ORDEN_COMPRA', 'PurchaseOrder', id, { numero: po.number, motivo: body.data.reason })
    return NextResponse.json({ message: `Orden ${po.number} cancelada.` })
  } catch (e) {
    return serverError('Error cancelando orden de compra', e)
  }
}
