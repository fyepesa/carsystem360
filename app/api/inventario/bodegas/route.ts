import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api'

export const dynamic = 'force-dynamic'

const schema = z.object({
  code: z
    .string({ error: 'Indique el código de la bodega.' })
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9-]{2,20}$/, { message: 'El código usa de 2 a 20 letras, números o guiones (ej.: BOD-NORTE).' }),
  name: reqText('El nombre', 80, 3),
  address: optText(160),
  city: optText(60),
  notes: optText(300),
})

/** Crea una bodega (Gerencia o Administrador: inventory.adjust_approve). Empieza sin existencias. */
export async function POST(req: Request) {
  const g = await apiGuard('inventory.adjust_approve')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  try {
    const dup = await prisma.warehouse.findUnique({ where: { code: d.code }, select: { id: true } })
    if (dup) return badRequest(`Ya existe una bodega con el código ${d.code}.`, 409)
    const w = await prisma.warehouse.create({ data: { code: d.code, name: d.name, address: d.address ?? null, city: d.city ?? null, notes: d.notes ?? null }, select: { id: true, code: true } })
    await audit(g.user, 'CREAR_BODEGA', 'Warehouse', w.id, { codigo: w.code, nombre: d.name })
    return NextResponse.json({ message: `${d.name} creada. Ingrese mercancía con una recepción de compra o un traslado.` }, { status: 201 })
  } catch (e) {
    return serverError('Error creando bodega', e)
  }
}
