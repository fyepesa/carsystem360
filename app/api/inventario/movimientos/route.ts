import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { alertReorder } from '@/lib/reorden'
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api'

export const dynamic = 'force-dynamic'

const schema = z.object({
  productId: z.string({ error: 'Seleccione el producto.' }).min(1, { message: 'Seleccione el producto.' }),
  type: z.enum(['ENTRADA', 'SALIDA', 'DEVOLUCION'], { error: 'Seleccione el tipo de movimiento.' }),
  quantity: z.coerce
    .number({ error: 'La cantidad debe ser un número.' })
    .int({ message: 'La cantidad debe ser un número entero.' })
    .min(1, { message: 'La cantidad debe ser mayor que cero.' })
    .max(100000, { message: 'Cantidad demasiado alta.' }),
  reason: reqText('El motivo', 300, 3),
  documentRef: optText(80),
})

class StockError extends Error {}

/** Registra una entrada, salida o devolución. Bodega y Administrador (inventory.move). */
export async function POST(req: Request) {
  const g = await apiGuard('inventory.move')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  const delta = d.type === 'SALIDA' ? -d.quantity : d.quantity

  try {
    const result = await prisma.$transaction(async (tx) => {
      const product = await tx.product.findFirst({ where: { id: d.productId, deletedAt: null }, select: { id: true, sku: true, name: true } })
      if (!product) throw new StockError('El producto no existe o está inactivo.')
      const updated = await tx.product.update({
        where: { id: product.id },
        data: { stockOnHand: { increment: delta } },
        select: { stockOnHand: true, stockReserved: true },
      })
      if (updated.stockOnHand < 0) throw new StockError(`Stock insuficiente: la salida dejaría el stock de ${product.sku} en negativo.`)
      if (updated.stockOnHand < updated.stockReserved)
        throw new StockError(`La salida afectaría unidades reservadas de ${product.sku} (reservadas: ${updated.stockReserved}).`)
      const movement = await tx.inventoryMovement.create({
        data: {
          productId: product.id,
          type: d.type,
          quantity: d.quantity,
          onHandAfter: updated.stockOnHand,
          reservedAfter: updated.stockReserved,
          reason: d.reason,
          documentRef: d.documentRef ?? null,
          userId: g.user.id,
          sourceFile: 'crm',
        },
        select: { id: true },
      })
      return { product, movement, onHand: updated.stockOnHand }
    })
    await audit(g.user, 'MOVIMIENTO_INVENTARIO', 'Product', result.product.id, {
      sku: result.product.sku,
      tipo: d.type,
      cantidad: d.quantity,
      stockDespues: result.onHand,
      movimientoId: result.movement.id,
    })
    if (d.type === 'SALIDA') await alertReorder([result.product.id])
    const label = d.type === 'SALIDA' ? 'Salida' : d.type === 'ENTRADA' ? 'Entrada' : 'Devolución'
    return NextResponse.json(
      { message: `${label} de ${d.quantity} u. registrada en ${result.product.sku}. Stock actual: ${result.onHand}.` },
      { status: 201 },
    )
  } catch (e) {
    if (e instanceof StockError) return badRequest(e.message, 409)
    return serverError('Error registrando movimiento de inventario', e)
  }
}
