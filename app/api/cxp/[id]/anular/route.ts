import { NextResponse } from 'next/server'
import { z } from 'zod'
import { apiGuard, audit } from '@/lib/authz'
import { parseBody, reqText } from '@/lib/api'
import { voidPurchaseInvoice } from '@/lib/contabilidad/cxp'
import { handleAccountingError } from '@/lib/contabilidad/http'

export const dynamic = 'force-dynamic'

/** Anula una cuenta por pagar sin pagos con su comprobante contrario (payables.manage). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('payables.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, z.object({ reason: reqText('El motivo', 300, 5) }))
  if (!body.ok) return body.response
  try {
    await voidPurchaseInvoice(id, body.data.reason, g.user)
    await audit(g.user, 'ANULAR_CXP', 'PurchaseInvoice', id, { motivo: body.data.reason })
    return NextResponse.json({ message: 'Cuenta por pagar anulada y reversada en contabilidad.' })
  } catch (e) {
    return handleAccountingError('Error anulando cuenta por pagar', e)
  }
}
