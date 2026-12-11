import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, isUniqueViolation, parseBody, serverError } from '@/lib/api'
import { thirdPartySchema } from '@/lib/contabilidad/terceros'

export const dynamic = 'force-dynamic'

/** Actualiza los datos tributarios de un tercero (accounting.manage). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('accounting.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, thirdPartySchema)
  if (!body.ok) return body.response
  try {
    const t = await prisma.thirdParty.update({ where: { id }, data: { ...body.data, dv: body.data.dv ?? null } })
    await audit(g.user, 'EDITAR_TERCERO', 'ThirdParty', id, { documento: `${t.documentType} ${t.documentNumber}` })
    return NextResponse.json({ message: `Tercero ${t.name} actualizado.` })
  } catch (e) {
    if (isUniqueViolation(e)) return badRequest('Ya existe un tercero con ese documento.', 409)
    return serverError('Error editando tercero', e)
  }
}
