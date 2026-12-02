import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { hasPermission } from '@/lib/rbac'
import { badRequest, serverError } from '@/lib/api'

export const dynamic = 'force-dynamic'

class PoError extends Error {}

/** Recibe la mercancía de una OC: ENTRADA a bodega por lo pendiente de cada línea (Compras o Bodega). */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('purchasing.view')
  if (!g.ok) return g.response
  if (!hasPermission(g.user.role, 'purchasing.manage') && !hasPermission(g.user.role, 'inventory.move')) {
    return badRequest('No tiene permiso para recibir mercancía.', 403)
  }
  const { id } = await params

  try {
    const result = await prisma.$transaction(async (tx) => {
      const po = await tx.purchaseOrder.findUnique({
        where: { id },
        select: { id: true, number: true, status: true, items: { select: { id: true, productId: true, quantity: true, quantityReceived: true } } },
      })
      if (!po) throw new PoError('La orden de compra no existe.')
      if (!['BORRADOR', 'ENVIADA'].includes(po.status)) throw new PoError(`No se puede recibir una orden en estado ${po.status}.`)
      let units = 0
      for (const it of po.items) {
        const pending = it.quantity - it.quantityReceived
        if (pending <= 0) continue
        const p = await tx.product.update({ where: { id: it.productId }, data: { stockOnHand: { increment: pending } }, select: { stockOnHand: true, stockReserved: true } })
        await tx.inventoryMovement.create({ data: { productId: it.productId, type: 'ENTRADA', quantity: pending, onHandAfter: p.stockOnHand, reservedAfter: p.stockReserved, reason: `Recepción de orden de compra ${po.number}`, documentRef: po.number, purchaseOrderId: po.id, userId: g.user.id, sourceFile: 'crm' } })
        await tx.purchaseOrderItem.update({ where: { id: it.id }, data: { quantityReceived: it.quantity } })
        units += pending
      }
      await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: 'RECIBIDA', receivedAt: new Date() } })
      return { ...po, units }
    })
    await audit(g.user, 'RECIBIR_ORDEN_COMPRA', 'PurchaseOrder', result.id, { numero: result.number, unidades: result.units })
    return NextResponse.json({ message: `Orden ${result.number} recibida: ${result.units} unidad(es) ingresaron a bodega.` })
  } catch (e) {
    if (e instanceof PoError) return badRequest(e.message, 409)
    return serverError('Error recibiendo orden de compra', e)
  }
}
