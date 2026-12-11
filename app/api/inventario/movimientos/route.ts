import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { alertReorder } from '@/lib/reorden'
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api'
import { FlowError, adjustStock } from '@/lib/stock'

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
  warehouseId: optText(40),
  // Costo unitario de una ENTRADA: recalcula el costo promedio ponderado. Vacío = entra al promedio vigente.
  unitCost: z.preprocess((v) => (v === '' || v == null ? undefined : v), z.coerce.number({ error: 'El costo debe ser un número.' }).min(0, { message: 'El costo no puede ser negativo.' }).max(1_000_000_000).optional()),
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
      const r = await adjustStock(tx, {
        productId: product.id, warehouseId: d.warehouseId, delta, type: d.type, reason: d.reason, documentRef: d.documentRef,
        unitCost: d.type === 'ENTRADA' ? d.unitCost : undefined,
      }, g.user)
      return { product, movement: { id: r.movementId }, onHand: r.onHand, warehouse: r.warehouse, warehouseOnHand: r.warehouseOnHand }
    })
    await audit(g.user, 'MOVIMIENTO_INVENTARIO', 'Product', result.product.id, {
      sku: result.product.sku,
      tipo: d.type,
      cantidad: d.quantity,
      stockDespues: result.onHand,
      bodega: result.warehouse,
      costoUnitario: d.unitCost ?? null,
      movimientoId: result.movement.id,
    })
    if (d.type === 'SALIDA') await alertReorder([result.product.id])
    const label = d.type === 'SALIDA' ? 'Salida' : d.type === 'ENTRADA' ? 'Entrada' : 'Devolución'
    return NextResponse.json(
      { message: `${label} de ${d.quantity} u. registrada en ${result.product.sku} (${result.warehouse}). Stock en la bodega: ${result.warehouseOnHand}; total: ${result.onHand}.` },
      { status: 201 },
    )
  } catch (e) {
    if (e instanceof StockError) return badRequest(e.message, 409)
    if (e instanceof FlowError) return badRequest(e.message, e.status)
    return serverError('Error registrando movimiento de inventario', e)
  }
}
