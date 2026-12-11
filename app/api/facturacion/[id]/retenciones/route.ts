import { NextResponse } from 'next/server'
import { z } from 'zod'
import { apiGuard, audit } from '@/lib/authz'
import { parseBody } from '@/lib/api'
import { registerCustomerWithholding } from '@/lib/contabilidad/ventas'
import { handleAccountingError, money } from '@/lib/contabilidad/http'

export const dynamic = 'force-dynamic'

const schema = z.object({ retefuente: money('La retención en la fuente').default(0), reteiva: money('El ReteIVA').default(0), reteica: money('El ReteICA').default(0) })

/** Registra las retenciones que el cliente le practicó a una factura: bajan el saldo del pedido (invoicing.issue). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('invoicing.issue')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  try {
    const r = await registerCustomerWithholding(id, body.data, g.user)
    await audit(g.user, 'RETENCION_CLIENTE', 'SalesInvoice', id, { ...body.data, comprobante: `${r.entry.type}-${r.entry.number}` })
    return NextResponse.json({ message: `Retenciones registradas en ${r.number} (${r.entry.type}-${r.entry.number}). Estado de pago del pedido: ${r.paymentStatus}.` }, { status: 201 })
  } catch (e) {
    return handleAccountingError('Error registrando retenciones', e)
  }
}
