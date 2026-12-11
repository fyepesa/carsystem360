import { NextResponse } from 'next/server'
import { apiGuard, audit } from '@/lib/authz'
import { syncPending } from '@/lib/contabilidad/sincronizar'
import { handleAccountingError } from '@/lib/contabilidad/http'

export const dynamic = 'force-dynamic'

/** Contabiliza los pagos y documentos que aún no tienen comprobante (accounting.manage). */
export async function POST() {
  const g = await apiGuard('accounting.manage')
  if (!g.ok) return g.response
  try {
    const r = await syncPending(g.user)
    await audit(g.user, 'CONTABILIZAR_PENDIENTES', 'JournalEntry', undefined, r)
    const msg = `Contabilizados: ${r.documentos} documento(s), ${r.pagos} pago(s) y ${r.ajustes} ajuste(s) de inventario.${r.errores.length ? ` Con error: ${r.errores.slice(0, 3).join(' · ')}` : ''}`
    return NextResponse.json({ message: msg, ...r })
  } catch (e) {
    return handleAccountingError('Error contabilizando pendientes', e)
  }
}
