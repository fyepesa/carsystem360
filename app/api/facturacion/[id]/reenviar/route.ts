import { NextResponse } from 'next/server'
import { apiGuard, audit } from '@/lib/authz'
import { transmit } from '@/lib/contabilidad/ventas'
import { handleAccountingError } from '@/lib/contabilidad/http'

export const dynamic = 'force-dynamic'

/** Reintenta el envío de una factura o nota rechazada o con error (invoicing.issue). Conserva el número. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('invoicing.issue')
  if (!g.ok) return g.response
  const { id } = await params
  try {
    const r = await transmit(id, g.user)
    await audit(g.user, 'REENVIAR_FACTURA', 'SalesInvoice', id, { numero: r.number, estado: r.status })
    return NextResponse.json({ message: `${r.number}: ${r.status}. ${r.message}` })
  } catch (e) {
    return handleAccountingError('Error reenviando factura', e)
  }
}
