import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { can } from '@/lib/rbac'
import { badRequest, lineQtys, optText, parseBody, serverError } from '@/lib/api'
import { FlowError, receivePurchaseOrder } from '@/lib/stock'

export const dynamic = 'force-dynamic'

const schema = z.object({
  // Bodega de recepción opcional: por defecto, la de la orden o la principal.
  warehouseId: optText(40),
  // Sin líneas se recibe todo lo pendiente.
  lines: lineQtys.optional(),
  faltante: z.enum(['ESPERAR', 'CERRAR']).optional(),
})

/** Recibe la mercancía de una OC, completa o por partes: ENTRADA a bodega (Compras o Bodega). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('purchasing.view')
  if (!g.ok) return g.response
  if (!can(g.user, 'purchasing.manage') && !can(g.user, 'inventory.move')) {
    return badRequest('No tiene permiso para recibir mercancía.', 403)
  }
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const result = await prisma.$transaction((tx) => receivePurchaseOrder(tx, id, g.user, d.warehouseId, { lines: d.lines, close: d.faltante === 'CERRAR' }))
    await audit(g.user, 'RECIBIR_ORDEN_COMPRA', 'PurchaseOrder', result.id, { numero: result.number, unidades: result.units, faltantes: result.missing, cerrada: result.closed, bodega: result.warehouse })
    const rest = result.missing === 0 ? 'Costo promedio actualizado.' : result.closed ? `Cerrada con ${result.missing} unidad(es) sin recibir.` : `Quedan ${result.missing} unidad(es) por recibir.`
    return NextResponse.json({ message: `Orden ${result.number} recibida en ${result.warehouse}: ${result.units} unidad(es). ${rest}` })
  } catch (e) {
    if (e instanceof FlowError) return badRequest(e.message, e.status)
    return serverError('Error recibiendo orden de compra', e)
  }
}
