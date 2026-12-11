import { NextResponse } from 'next/server'
import { z } from 'zod'
import { apiGuard, audit } from '@/lib/authz'
import { parseBody } from '@/lib/api'
import { closePeriod, closeYear, reopenPeriod } from '@/lib/contabilidad/cierres'
import { handleAccountingError } from '@/lib/contabilidad/http'

export const dynamic = 'force-dynamic'

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('cerrar'), period: z.string() }),
  z.object({ action: z.literal('reabrir'), period: z.string(), reason: z.string().trim().min(5, 'Indique el motivo de la reapertura.').max(300) }),
  z.object({ action: z.literal('cierre_anual'), year: z.coerce.number().int().min(2000).max(2100) }),
])

/** Cierra o reabre un periodo y genera el comprobante de cierre anual (accounting.close). */
export async function POST(req: Request) {
  const g = await apiGuard('accounting.close')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  try {
    if (d.action === 'cerrar') {
      await closePeriod(d.period, g.user)
      await audit(g.user, 'CERRAR_PERIODO', 'AccountingPeriod', d.period)
      return NextResponse.json({ message: `Periodo ${d.period} cerrado.` })
    }
    if (d.action === 'reabrir') {
      await reopenPeriod(d.period)
      await audit(g.user, 'REABRIR_PERIODO', 'AccountingPeriod', d.period, { motivo: d.reason })
      return NextResponse.json({ message: `Periodo ${d.period} reabierto.` })
    }
    const e = await closeYear(d.year, g.user)
    await audit(g.user, 'CIERRE_ANUAL', 'JournalEntry', e.id, { anio: d.year })
    return NextResponse.json({ message: e.created ? `Comprobante de cierre CI-${e.number} del año ${d.year} registrado.` : `El año ${d.year} ya tenía su cierre (CI-${e.number}).` })
  } catch (e) {
    return handleAccountingError('Error en cierre contable', e)
  }
}
