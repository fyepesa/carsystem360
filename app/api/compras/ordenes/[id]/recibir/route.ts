import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { hasPermission } from '@/lib/rbac'
import { badRequest, serverError } from '@/lib/api'
import { FlowError, receivePurchaseOrder } from '@/lib/stock'

export const dynamic = 'force-dynamic'

/** Recibe la mercancía de una OC: ENTRADA a bodega por lo pendiente de cada línea (Compras o Bodega). */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('purchasing.view')
  if (!g.ok) return g.response
  if (!hasPermission(g.user.role, 'purchasing.manage') && !hasPermission(g.user.role, 'inventory.move')) {
    return badRequest('No tiene permiso para recibir mercancía.', 403)
  }
  const { id } = await params

  try {
    const result = await prisma.$transaction((tx) => receivePurchaseOrder(tx, id, g.user))
    await audit(g.user, 'RECIBIR_ORDEN_COMPRA', 'PurchaseOrder', result.id, { numero: result.number, unidades: result.units })
    return NextResponse.json({ message: `Orden ${result.number} recibida: ${result.units} unidad(es) ingresaron a bodega.` })
  } catch (e) {
    if (e instanceof FlowError) return badRequest(e.message, e.status)
    return serverError('Error recibiendo orden de compra', e)
  }
}
