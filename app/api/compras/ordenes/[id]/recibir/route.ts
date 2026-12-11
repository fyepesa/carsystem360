import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { hasPermission } from '@/lib/rbac'
import { badRequest, readJson, serverError } from '@/lib/api'
import { FlowError, receivePurchaseOrder } from '@/lib/stock'

export const dynamic = 'force-dynamic'

/** Recibe la mercancía de una OC: ENTRADA a bodega por lo pendiente de cada línea (Compras o Bodega). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('purchasing.view')
  if (!g.ok) return g.response
  if (!hasPermission(g.user.role, 'purchasing.manage') && !hasPermission(g.user.role, 'inventory.move')) {
    return badRequest('No tiene permiso para recibir mercancía.', 403)
  }
  const { id } = await params

  try {
    // Bodega de recepción opcional: por defecto, la de la orden o la principal.
    const raw = (await readJson(req)) as { warehouseId?: unknown } | null
    const warehouseId = typeof raw?.warehouseId === 'string' && raw.warehouseId.trim() ? raw.warehouseId.trim() : null
    const result = await prisma.$transaction((tx) => receivePurchaseOrder(tx, id, g.user, warehouseId))
    await audit(g.user, 'RECIBIR_ORDEN_COMPRA', 'PurchaseOrder', result.id, { numero: result.number, unidades: result.units, bodega: result.warehouse })
    return NextResponse.json({ message: `Orden ${result.number} recibida en ${result.warehouse}: ${result.units} unidad(es). Costo promedio actualizado.` })
  } catch (e) {
    if (e instanceof FlowError) return badRequest(e.message, e.status)
    return serverError('Error recibiendo orden de compra', e)
  }
}
