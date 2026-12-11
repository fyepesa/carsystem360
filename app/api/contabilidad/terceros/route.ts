import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, isUniqueViolation, parseBody, serverError } from '@/lib/api'
import { thirdPartySchema } from '@/lib/contabilidad/terceros'

export const dynamic = 'force-dynamic'

/** Registra un tercero con validación del dígito de verificación del NIT (accounting.manage). */
export async function POST(req: Request) {
  const g = await apiGuard('accounting.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, thirdPartySchema)
  if (!body.ok) return body.response
  const d = body.data
  try {
    const t = await prisma.thirdParty.create({ data: { ...d, dv: d.dv ?? null, roles: 'OTRO' } })
    await audit(g.user, 'CREAR_TERCERO', 'ThirdParty', t.id, { documento: `${t.documentType} ${t.documentNumber}` })
    return NextResponse.json({ message: `Tercero ${t.name} registrado${t.dv ? ` (NIT ${t.documentNumber}-${t.dv})` : ''}.` }, { status: 201 })
  } catch (e) {
    if (isUniqueViolation(e)) return badRequest('Ya existe un tercero con ese documento.', 409)
    return serverError('Error creando tercero', e)
  }
}
