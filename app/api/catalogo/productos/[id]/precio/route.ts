import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, reqText, serverError } from '@/lib/api'
import { marginPct } from '@/lib/price-rules'
import { minMarginPct } from '@/lib/settings'

export const dynamic = 'force-dynamic'

const schema = z.object({
  price: z.coerce.number({ error: 'El precio debe ser un número.' }).positive({ message: 'El precio debe ser mayor que cero.' }).max(1_000_000_000),
  reason: reqText('El motivo del cambio', 300, 5),
})

/** Cambia el precio de lista de un producto. Solo gerencia (catalog.price). Queda en auditoría con precio anterior y nuevo. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('catalog.price')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const p = await prisma.product.findFirst({ where: { id, deletedAt: null }, select: { id: true, sku: true, price: true, cost: true } })
    if (!p) return badRequest('El producto no existe.', 404)
    if (Number(p.price) === d.price) return badRequest('El precio nuevo es igual al actual.')
    const min = await minMarginPct()
    const margin = marginPct(d.price, p.cost === null ? null : Number(p.cost))
    if (margin !== null && margin < min) {
      return badRequest(`Con ese precio el margen sería ${margin} %, por debajo del mínimo de ${min} %.`)
    }
    await prisma.product.update({ where: { id }, data: { price: d.price } })
    await audit(g.user, 'CAMBIAR_PRECIO', 'Product', id, { sku: p.sku, precioAnterior: Number(p.price), precioNuevo: d.price, margen: margin, motivo: d.reason })
    return NextResponse.json({ message: `Precio de ${p.sku} actualizado.` })
  } catch (e) {
    return serverError('Error cambiando precio', e)
  }
}
