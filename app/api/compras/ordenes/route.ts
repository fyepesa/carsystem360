import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, reqText, serverError, withCodeRetry } from '@/lib/api'
import { nextSerial } from '@/lib/consecutivos'
import { computeLines, itemsSchema } from '@/lib/pricing'
import { FlowError, resolveWarehouse } from '@/lib/stock'

export const dynamic = 'force-dynamic'

class PoError extends Error {}

const schema = z.object({
  supplierId: reqText('El proveedor', 40, 5),
  notes: optText(400),
  // Bodega de destino (vacío = principal); se puede cambiar al recibir.
  warehouseId: optText(40),
  items: itemsSchema,
})

/** Crea una orden de compra a proveedor (purchasing.manage). El costo unitario neto = costo × (1 − % desc.). */
export async function POST(req: Request) {
  const g = await apiGuard('purchasing.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const supplier = await prisma.supplier.findFirst({ where: { id: d.supplierId, active: true }, select: { id: true, name: true } })
    if (!supplier) return badRequest('El proveedor no existe o está inactivo.')
    const result = await withCodeRetry(() =>
      prisma.$transaction(async (tx) => {
        const computed = await computeLines(tx, d.items, { mode: 'purchase' })
        if ('error' in computed) throw new PoError(computed.error)
        const wh = await resolveWarehouse(tx, d.warehouseId)
        const number = await nextSerial(tx, 'compra')
        return tx.purchaseOrder.create({
          data: {
            number, supplierId: supplier.id, status: 'ENVIADA', notes: d.notes ?? null, total: computed.total, createdById: g.user.id, warehouseId: wh.id,
            items: { create: computed.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitCost: Math.round((l.lineTotal / l.quantity) * 100) / 100 })) },
          },
          select: { id: true, number: true, total: true },
        })
      }),
    )
    await audit(g.user, 'CREAR_ORDEN_COMPRA', 'PurchaseOrder', result.id, { numero: result.number, proveedor: supplier.name, total: Number(result.total) })
    return NextResponse.json({ message: `Orden de compra ${result.number} creada para ${supplier.name}.` }, { status: 201 })
  } catch (e) {
    if (e instanceof PoError) return badRequest(e.message)
    if (e instanceof FlowError) return badRequest(e.message, e.status)
    return serverError('Error creando orden de compra', e)
  }
}
