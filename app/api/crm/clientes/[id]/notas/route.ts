import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, reqText, serverError } from '@/lib/api'
import { crmScope } from '@/lib/scope'

export const dynamic = 'force-dynamic'

const schema = z.object({ content: reqText('La nota', 1000) })

/** Agrega una nota interna a la ficha del cliente (crm.create, dentro de la cartera del usuario). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('crm.create')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  try {
    const c = await prisma.customer.findFirst({ where: { AND: [{ id }, crmScope(g.user)] }, select: { code: true } })
    if (!c) return badRequest('El cliente no existe o no está en su cartera.', 404)
    const note = await prisma.customerNote.create({ data: { customerId: id, authorId: g.user.id, content: body.data.content }, select: { id: true } })
    await audit(g.user, 'CREAR_NOTA_CLIENTE', 'CustomerNote', note.id, { cliente: c.code })
    return NextResponse.json({ message: `Nota agregada a ${c.code}.` }, { status: 201 })
  } catch (e) {
    return serverError('Error al agregar nota', e)
  }
}
