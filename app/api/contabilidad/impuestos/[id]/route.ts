import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { parseBody, serverError } from '@/lib/api'
import { boolish } from '@/lib/contabilidad/http'

export const dynamic = 'force-dynamic'

const pct = z.coerce.number().min(0, 'La tarifa no puede ser negativa.').max(100, 'La tarifa máxima es 100 %.')
const schema = z.object({
  rate: pct.optional(),
  rateNonDeclarant: z.union([z.literal(''), pct]).optional().transform((v) => (v === '' ? null : v)),
  baseUvt: z.coerce.number().min(0).max(100_000).optional(),
  accountCode: z.string().trim().regex(/^\d{4,10}$/, 'Cuenta inválida.').optional(),
  legalRef: z.string().trim().max(300).optional(),
  active: boolish,
})

/** Actualiza tarifa, base en UVT o cuenta de un impuesto o retención (accounting.manage). Queda en auditoría. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('accounting.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  try {
    const before = await prisma.taxRule.findUnique({ where: { id } })
    const t = await prisma.taxRule.update({ where: { id }, data: body.data })
    await audit(g.user, 'EDITAR_IMPUESTO', 'TaxRule', id, { codigo: t.code, antes: { tarifa: Number(before?.rate), base: Number(before?.baseUvt) }, despues: body.data })
    return NextResponse.json({ message: `${t.name} actualizado.` })
  } catch (e) {
    return serverError('Error editando impuesto', e)
  }
}
