import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, serverError, withCodeRetry } from '@/lib/api'
import { nextSerial } from '@/lib/consecutivos'
import { FlowError, resolveWarehouse } from '@/lib/stock'

export const dynamic = 'force-dynamic'

const schema = z.object({
  warehouseId: z.string({ error: 'Seleccione la bodega contada.' }).min(1, { message: 'Seleccione la bodega contada.' }),
  notes: optText(300),
  // En el diálogo de líneas la cantidad es lo contado físicamente (puede ser 0).
  items: z
    .array(z.object({ productId: z.string().min(1), quantity: z.coerce.number().int().min(0).max(1_000_000) }), { error: 'Agregue al menos un producto.' })
    .min(1, { message: 'Agregue al menos un producto.' })
    .max(500),
})

/**
 * Registra un conteo físico de una bodega (inventory.count). Compara lo contado con las existencias de esa
 * bodega en este momento; las diferencias quedan pendientes de investigación y NUNCA ajustan el stock solas.
 */
export async function POST(req: Request) {
  const g = await apiGuard('inventory.count')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  const counted = new Map<string, number>()
  for (const i of d.items) {
    if (counted.has(i.productId)) return badRequest('Cada producto debe aparecer una sola vez en el conteo.')
    counted.set(i.productId, i.quantity)
  }
  try {
    const r = await withCodeRetry(() =>
      prisma.$transaction(async (tx) => {
        const wh = await resolveWarehouse(tx, d.warehouseId)
        const products = await tx.product.findMany({ where: { id: { in: [...counted.keys()] }, deletedAt: null }, select: { id: true, stockOnHand: true, warehouseStocks: { select: { warehouseId: true, onHand: true } } } })
        if (products.length !== counted.size) throw new FlowError('Uno o más productos no existen o están inactivos.', 400)
        const main = (await tx.warehouse.findFirst({ where: { isMain: true }, select: { id: true } }))?.id
        const code = await nextSerial(tx, 'conteo')
        const lines = products.map((p) => {
          // Producto sin filas por bodega (anterior a multibodega): todo su stock está en la principal.
          const system = p.warehouseStocks.length === 0 ? (wh.id === main ? p.stockOnHand : 0) : (p.warehouseStocks.find((s) => s.warehouseId === wh.id)?.onHand ?? 0)
          const physical = counted.get(p.id)!
          const difference = physical - system
          return { productId: p.id, systemQty: system, physicalQty: physical, difference, status: difference === 0 ? ('SIN_DIFERENCIA' as const) : ('PENDIENTE_INVESTIGACION' as const) }
        })
        const c = await tx.inventoryCount.create({
          data: { code, countDate: new Date(), status: lines.some((l) => l.difference !== 0) ? 'ABIERTO' : 'CERRADO', notes: d.notes ?? null, createdById: g.user.id, warehouseId: wh.id, sourceFile: 'crm', lines: { create: lines } },
          select: { id: true, code: true },
        })
        return { ...c, warehouse: wh.name, differences: lines.filter((l) => l.difference !== 0).length, total: lines.length }
      }),
    )
    await audit(g.user, 'REGISTRAR_CONTEO', 'InventoryCount', r.id, { codigo: r.code, bodega: r.warehouse, lineas: r.total, diferencias: r.differences })
    return NextResponse.json({ message: `Conteo ${r.code} de ${r.warehouse}: ${r.total} producto(s), ${r.differences} con diferencia.` }, { status: 201 })
  } catch (e) {
    if (e instanceof FlowError) return badRequest(e.message, e.status)
    return serverError('Error registrando conteo', e)
  }
}
