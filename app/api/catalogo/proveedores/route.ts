import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api'

export const dynamic = 'force-dynamic'

const schema = z.object({
  name: reqText('El nombre', 120, 2),
  taxId: optText(40),
  contactName: optText(120),
  phone: optText(40),
  email: z.string().trim().email({ message: 'Correo inválido.' }).optional().or(z.literal('')).transform((v) => (v ? v : undefined)),
  leadTimeDays: z.coerce.number().int().min(0).max(365).optional(),
})

/** Crea un proveedor (purchasing.manage o catalog.manage). */
export async function POST(req: Request) {
  const g = await apiGuard('purchasing.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  try {
    const dup = await prisma.supplier.findUnique({ where: { name: d.name }, select: { id: true } })
    if (dup) return badRequest(`Ya existe el proveedor "${d.name}".`, 409)
    const created = await prisma.supplier.create({
      data: { name: d.name, taxId: d.taxId ?? null, contactName: d.contactName ?? null, phone: d.phone ?? null, email: d.email ?? null, leadTimeDays: d.leadTimeDays ?? null, sourceFile: 'crm' },
      select: { id: true, name: true },
    })
    await audit(g.user, 'CREAR_PROVEEDOR', 'Supplier', created.id, { nombre: created.name })
    return NextResponse.json({ message: `Proveedor "${created.name}" creado.` }, { status: 201 })
  } catch (e) {
    return serverError('Error creando proveedor', e)
  }
}
