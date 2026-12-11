import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, isUniqueViolation, parseBody, reqText, serverError } from '@/lib/api'
import { natureFor, parentOf } from '@/lib/contabilidad/puc'
import { boolish } from '@/lib/contabilidad/http'

export const dynamic = 'force-dynamic'

const schema = z.object({
  code: z.string().trim().regex(/^\d{6,10}$/, 'Código de 6, 8 o 10 dígitos (subcuenta o auxiliar).'),
  name: reqText('El nombre', 120),
  requiresThirdParty: boolish,
})

/** Crea una subcuenta o auxiliar bajo una cuenta existente (accounting.manage). */
export async function POST(req: Request) {
  const g = await apiGuard('accounting.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  if (![6, 8, 10].includes(d.code.length)) return badRequest('El código debe tener 6, 8 o 10 dígitos.')
  const parent = parentOf(d.code)!
  try {
    const p = await prisma.ledgerAccount.findUnique({ where: { code: parent }, select: { nature: true, requiresThirdParty: true } })
    if (!p) return badRequest(`No existe la cuenta padre ${parent}. Créela primero.`)
    const used = await prisma.journalLine.count({ where: { account: { code: parent } } })
    if (used > 0) return badRequest(`La cuenta ${parent} ya tiene movimientos: no se le pueden crear subcuentas (los saldos quedarían en la cuenta padre).`, 409)
    const a = await prisma.ledgerAccount.create({
      data: { code: d.code, name: d.name, nature: p.nature ?? natureFor(d.code), level: d.code.length, parentCode: parent, requiresThirdParty: d.requiresThirdParty ?? p.requiresThirdParty },
    })
    await audit(g.user, 'CREAR_CUENTA', 'LedgerAccount', a.id, { codigo: a.code, nombre: a.name })
    return NextResponse.json({ message: `Cuenta ${a.code} ${a.name} creada.` }, { status: 201 })
  } catch (e) {
    if (isUniqueViolation(e)) return badRequest('Ya existe una cuenta con ese código.', 409)
    return serverError('Error creando cuenta', e)
  }
}
