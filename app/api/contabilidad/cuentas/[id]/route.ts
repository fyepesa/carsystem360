import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { parseBody, serverError } from '@/lib/api'
import { boolish } from '@/lib/contabilidad/http'

export const dynamic = 'force-dynamic'

const schema = z.object({ name: z.string().trim().min(2).max(120).optional(), active: boolish, requiresThirdParty: boolish })

/** Edita nombre, estado o exigencia de tercero de una cuenta (accounting.manage). El código no cambia. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('accounting.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  try {
    const a = await prisma.ledgerAccount.update({ where: { id }, data: body.data })
    await audit(g.user, 'EDITAR_CUENTA', 'LedgerAccount', id, body.data)
    return NextResponse.json({ message: `Cuenta ${a.code} actualizada.` })
  } catch (e) {
    return serverError('Error editando cuenta', e)
  }
}
