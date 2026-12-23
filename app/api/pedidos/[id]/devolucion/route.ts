import { after, NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, lineQtys, optText, parseBody, reqText, serverError } from '@/lib/api'
import { notifyOrderOwners, notifyPermission } from '@/lib/avisos-internos'
import { syncProductsOfOrder } from '@/lib/canales/servicio'
import { FlowError, returnOrder } from '@/lib/stock'

export const dynamic = 'force-dynamic'

const schema = z.object({
  lines: lineQtys,
  estado: z.enum(['BUENO', 'AVERIADO'], { error: 'Seleccione el estado del producto.' }),
  motivo: reqText('El motivo', 300),
  warehouseId: optText(40),
})

/** Registra lo que regresó a bodega de un pedido despachado (orders.prepare). El dinero lo resuelve ventas. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('orders.prepare')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  const damaged = d.estado === 'AVERIADO'

  try {
    const r = await prisma.$transaction((tx) => returnOrder(tx, id, { lines: d.lines, reason: d.motivo, damaged, warehouseId: d.warehouseId }, g.user))
    if (!damaged) after(() => syncProductsOfOrder(r.id).catch(() => undefined))
    await audit(g.user, 'DEVOLUCION_PEDIDO', 'Order', r.id, { numero: r.number, unidades: r.units, total: r.full, averiado: damaged, motivo: d.motivo })
    const invoice = await prisma.salesInvoice.findFirst({ where: { orderId: r.id, kind: 'FACTURA', status: 'ACEPTADA' }, select: { fullNumber: true } })
    const aviso = { type: 'PEDIDO_DEVUELTO', title: `Pedido ${r.number}: ${r.full ? 'devuelto completo' : `devolución de ${r.units} unidad(es)`}` }
    if (invoice) await notifyPermission('invoicing.issue', { ...aviso, message: `Motivo: ${d.motivo}. Haga la nota crédito de la factura ${invoice.fullNumber}.`, link: '/admin/pedidos?vista=facturas' }, g.user.id)
    await notifyOrderOwners(r.id, { ...aviso, message: `Motivo: ${d.motivo}. Acuerde con el cliente el cambio o el reembolso.`, link: '/admin/pedidos' }, g.user.id)
    return NextResponse.json({ message: `Devolución de ${r.number} registrada: ${r.units} unidad(es) ${damaged ? 'averiadas, sin sumar al stock' : `en ${r.warehouse}`}.` })
  } catch (e) {
    if (e instanceof FlowError) return badRequest(e.message, e.status)
    return serverError('Error registrando devolución', e)
  }
}
