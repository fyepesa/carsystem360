import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { parseBody } from '@/lib/api'
import { postEntry } from '@/lib/contabilidad/asientos'
import { handleAccountingError } from '@/lib/contabilidad/http'

export const dynamic = 'force-dynamic'

const schema = z.object({
  type: z.enum(['CC', 'SI'], { error: 'Tipo de comprobante inválido.' }),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida.'),
  description: z.string().trim().min(3, 'Escriba el concepto del comprobante.').max(300),
  lines: z
    .array(z.object({
      accountCode: z.string().trim().regex(/^\d{1,10}$/, 'Cuenta inválida.'),
      thirdPartyId: z.string().trim().max(40).optional().transform((v) => v || undefined),
      description: z.string().trim().max(200).optional(),
      debit: z.coerce.number().min(0).max(100_000_000_000).default(0),
      credit: z.coerce.number().min(0).max(100_000_000_000).default(0),
    }))
    .min(2, 'El comprobante necesita al menos dos líneas.')
    .max(200),
})

/** Nota contable manual o saldos iniciales (accounting.manage). Debe cuadrar y caer en un periodo abierto. */
export async function POST(req: Request) {
  const g = await apiGuard('accounting.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  try {
    const e = await prisma.$transaction((tx) =>
      postEntry(tx, { type: d.type, date: new Date(`${d.date}T12:00:00-05:00`), description: d.description, lines: d.lines, sourceType: 'MANUAL', actor: g.user }),
    )
    await audit(g.user, 'CREAR_COMPROBANTE', 'JournalEntry', e.id, { tipo: e.type, numero: e.number })
    return NextResponse.json({ message: `Comprobante ${e.type}-${e.number} registrado.` }, { status: 201 })
  } catch (e) {
    return handleAccountingError('Error registrando comprobante', e)
  }
}
