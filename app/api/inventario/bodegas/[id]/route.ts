import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api'

export const dynamic = 'force-dynamic'

const yesNo = z.enum(['si', 'no']).optional()
const schema = z.object({
  name: reqText('El nombre', 80, 3),
  address: optText(160),
  city: optText(60),
  notes: optText(300),
  active: yesNo,
  isMain: yesNo,
})

/**
 * Edita una bodega (inventory.adjust_approve). Solo se desactiva si no tiene existencias ni reservas y no es
 * la principal. Marcarla como principal desmarca la anterior (pedidos y compras sin bodega usan la principal).
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('inventory.adjust_approve')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  try {
    const w = await prisma.warehouse.findUnique({ where: { id }, select: { id: true, name: true, isMain: true, active: true } })
    if (!w) return badRequest('La bodega no existe.', 404)
    const deactivate = d.active === 'no' && w.active
    const makeMain = d.isMain === 'si' && !w.isMain
    if (deactivate) {
      if (w.isMain) return badRequest('La bodega principal no se puede desactivar. Marque otra como principal primero.', 409)
      const stock = await prisma.warehouseStock.aggregate({ where: { warehouseId: id }, _sum: { onHand: true, reserved: true } })
      if ((stock._sum.onHand ?? 0) !== 0 || (stock._sum.reserved ?? 0) !== 0) {
        return badRequest(`La bodega ${w.name} tiene ${stock._sum.onHand ?? 0} unidad(es) y ${stock._sum.reserved ?? 0} reservada(s). Trasládelas antes de desactivarla.`, 409)
      }
    }
    if (makeMain && d.active === 'no') return badRequest('Una bodega inactiva no puede ser la principal.', 409)
    await prisma.$transaction(async (tx) => {
      if (makeMain) await tx.warehouse.updateMany({ where: { isMain: true }, data: { isMain: false } })
      await tx.warehouse.update({
        where: { id },
        data: {
          name: d.name, address: d.address ?? null, city: d.city ?? null, notes: d.notes ?? null,
          ...(d.active ? { active: d.active === 'si' } : {}), ...(makeMain ? { isMain: true } : {}),
        },
      })
    })
    await audit(g.user, 'EDITAR_BODEGA', 'Warehouse', id, { nombre: d.name, activa: d.active ?? null, principal: makeMain })
    return NextResponse.json({ message: `${d.name} actualizada.` })
  } catch (e) {
    return serverError('Error editando bodega', e)
  }
}
