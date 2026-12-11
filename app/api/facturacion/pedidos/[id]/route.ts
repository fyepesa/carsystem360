import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody } from '@/lib/api'
import { issueInvoiceFromOrder } from '@/lib/contabilidad/ventas'
import { handleAccountingError, thirdPartyFields } from '@/lib/contabilidad/http'
import { thirdPartyFromForm } from '@/lib/contabilidad/tercero-form'

export const dynamic = 'force-dynamic'

const schema = z.object({
  paymentForm: z.enum(['CONTADO', 'CREDITO'], { error: 'Seleccione la forma de pago.' }),
  dueDays: z.coerce.number().int().min(1).max(365).optional(),
  paymentMeans: z.string().trim().max(40).optional(),
  ...thirdPartyFields,
})

/** Emite la factura electrónica de un pedido (invoicing.issue). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('invoicing.issue')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  try {
    const order = await prisma.order.findUnique({ where: { id }, select: { customer: { select: { name: true } } } })
    const tp = thirdPartyFromForm(d, order?.customer?.name ?? 'Cliente')
    if (!tp.ok) return badRequest(tp.error)
    const r = await issueInvoiceFromOrder(id, { paymentForm: d.paymentForm, dueDays: d.dueDays, paymentMeans: d.paymentMeans, thirdParty: tp.data }, g.user)
    await audit(g.user, 'EMITIR_FACTURA', 'SalesInvoice', r.id, { numero: r.number, estado: r.status, simulada: r.simulated })
    const base = r.status === 'ACEPTADA' ? `Factura ${r.number} emitida${r.simulated ? ' (simulación, sin envío a la DIAN)' : ''} y contabilizada.` : `Factura ${r.number}: ${r.status}. ${r.message}`
    return NextResponse.json({ message: [base, r.warning].filter(Boolean).join(' ') }, { status: r.status === 'ACEPTADA' ? 201 : 202 })
  } catch (e) {
    return handleAccountingError('Error emitiendo factura', e)
  }
}
