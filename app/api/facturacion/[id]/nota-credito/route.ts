import { NextResponse } from 'next/server'
import { z } from 'zod'
import { apiGuard, audit } from '@/lib/authz'
import { parseBody, reqText } from '@/lib/api'
import { issueCreditNote } from '@/lib/contabilidad/ventas'
import { boolish, handleAccountingError } from '@/lib/contabilidad/http'

export const dynamic = 'force-dynamic'

const schema = z.object({
  concept: z.enum(['2', '3', '4', '5'], { error: 'Seleccione el concepto de la nota.' }),
  reason: reqText('El motivo', 300, 5),
  amount: z.coerce.number().positive().max(100_000_000_000).optional(),
  taxRate: z.coerce.number().min(0).max(100).optional(),
  returnGoods: boolish,
})

/** Nota crédito sobre una factura aceptada: anulación total o ajuste por valor (invoicing.issue). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('invoicing.issue')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  try {
    const r = await issueCreditNote(id, body.data, g.user)
    await audit(g.user, 'NOTA_CREDITO', 'SalesInvoice', r.id, { numero: r.number, factura: id, concepto: body.data.concept, estado: r.status })
    return NextResponse.json({ message: r.status === 'ACEPTADA' ? `Nota crédito ${r.number} emitida${r.simulated ? ' (simulación)' : ''} y contabilizada.` : `${r.number}: ${r.status}. ${r.message}` }, { status: 201 })
  } catch (e) {
    return handleAccountingError('Error emitiendo nota crédito', e)
  }
}
