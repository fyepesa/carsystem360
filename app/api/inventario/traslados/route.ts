import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, serverError, withCodeRetry } from '@/lib/api'
import { nextSerial } from '@/lib/consecutivos'
import { FlowError, transferStock } from '@/lib/stock'

export const dynamic = 'force-dynamic'

const schema = z.object({
  fromWarehouseId: z.string({ error: 'Seleccione la bodega de origen.' }).min(1, { message: 'Seleccione la bodega de origen.' }),
  toWarehouseId: z.string({ error: 'Seleccione la bodega de destino.' }).min(1, { message: 'Seleccione la bodega de destino.' }),
  notes: optText(300),
  items: z
    .array(z.object({ productId: z.string().min(1), quantity: z.coerce.number().int().min(1).max(100000) }), { error: 'Agregue al menos un producto.' })
    .min(1, { message: 'Agregue al menos un producto.' })
    .max(100),
})

/** Traslado entre bodegas (Bodega y Administrador: inventory.move). Solo mueve unidades disponibles. */
export async function POST(req: Request) {
  const g = await apiGuard('inventory.move')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  try {
    const ids = [...new Set(d.items.map((i) => i.productId))]
    const n = await prisma.product.count({ where: { id: { in: ids }, deletedAt: null } })
    if (n !== ids.length) return badRequest('Uno o más productos no existen o están inactivos.')
    const r = await withCodeRetry(() =>
      prisma.$transaction(async (tx) => transferStock(tx, { number: await nextSerial(tx, 'traslado'), ...d }, g.user)),
    )
    await audit(g.user, 'TRASLADO_BODEGAS', 'StockTransfer', r.id, { numero: r.number, origen: r.from, destino: r.to, unidades: r.units })
    return NextResponse.json({ message: `Traslado ${r.number}: ${r.units} unidad(es) de ${r.from} a ${r.to}.` }, { status: 201 })
  } catch (e) {
    if (e instanceof FlowError) return badRequest(e.message, e.status)
    return serverError('Error registrando traslado', e)
  }
}
