import { NextResponse } from 'next/server'
import { z } from 'zod'
import { apiGuard, audit } from '@/lib/authz'
import { optDate, optText, parseBody } from '@/lib/api'
import { PAYMENT_METHODS } from '@/lib/catalogs'
import { paySupplier } from '@/lib/contabilidad/cxp'
import { handleAccountingError } from '@/lib/contabilidad/http'
import { formatCOP } from '@/lib/format'

export const dynamic = 'force-dynamic'

const schema = z.object({
  amount: z.coerce.number({ error: 'El valor debe ser un número.' }).positive({ message: 'El valor debe ser mayor que cero.' }).max(100_000_000_000),
  method: z.enum(PAYMENT_METHODS, { error: 'Seleccione el medio de pago.' }),
  reference: optText(80),
  date: optDate('Fecha del pago'),
})

/** Registra un pago a proveedor (comprobante de egreso) (payables.manage). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('payables.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  try {
    const r = await paySupplier(id, body.data, g.user)
    await audit(g.user, 'PAGO_PROVEEDOR', 'PurchaseInvoice', id, { valor: body.data.amount, medio: body.data.method, comprobante: `CE-${r.entry.number}` })
    return NextResponse.json({ message: `Pago registrado (CE-${r.entry.number}). Saldo: ${formatCOP(r.balance)}.` }, { status: 201 })
  } catch (e) {
    return handleAccountingError('Error registrando pago a proveedor', e)
  }
}
