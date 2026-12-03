import { NextResponse } from 'next/server'
import { apiGuard, audit } from '@/lib/authz'
import { serverError } from '@/lib/api'
import { processReminders } from '@/lib/marketing'
import { cronOk } from '@/lib/cron'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Tarea programada de Vercel (vercel.json → schedules) o programador externo, con «Authorization: Bearer CRON_SECRET». */
export async function GET(req: Request) {
  if (!cronOk(req)) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })
  try {
    return NextResponse.json(await processReminders())
  } catch (e) {
    return serverError('Error procesando recordatorios (programados)', e)
  }
}

/** Botón «Enviar recordatorios pendientes» del módulo de marketing. */
export async function POST() {
  const g = await apiGuard('marketing.manage')
  if (!g.ok) return g.response
  try {
    const r = await processReminders()
    await audit(g.user, 'PROCESAR_RECORDATORIOS', 'FollowUpTask', undefined, { enviados: r.enviados.length })
    return NextResponse.json({
      message: r.enviados.length ? `Se enviaron ${r.enviados.length} recordatorio(s): ${r.enviados.map((e) => `${e.cotizacion} (${e.numero}/2, ${e.version})`).join(', ')}.` : 'No hay recordatorios pendientes por enviar.',
      ...r,
    })
  } catch (e) {
    return serverError('Error procesando recordatorios', e)
  }
}
