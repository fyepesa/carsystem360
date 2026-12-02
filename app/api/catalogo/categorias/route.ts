import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, reqText, serverError } from '@/lib/api'

export const dynamic = 'force-dynamic'

const schema = z.object({ name: reqText('El nombre', 80, 2) })

/** Crea una categoría de productos (catalog.manage). */
export async function POST(req: Request) {
  const g = await apiGuard('catalog.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  try {
    const dup = await prisma.productCategory.findUnique({ where: { name: d.name }, select: { id: true } })
    if (dup) return badRequest(`Ya existe la categoría "${d.name}".`, 409)
    const created = await prisma.productCategory.create({ data: { name: d.name }, select: { id: true, name: true } })
    await audit(g.user, 'CREAR_CATEGORIA', 'ProductCategory', created.id, { nombre: created.name })
    return NextResponse.json({ message: `Categoría "${created.name}" creada.` }, { status: 201 })
  } catch (e) {
    return serverError('Error creando categoría', e)
  }
}
