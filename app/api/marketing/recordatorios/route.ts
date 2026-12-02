import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { apiGuard, audit } from '@/lib/authz'
import { serverError } from '@/lib/api'
import { processReminders } from '@/lib/marketing'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

function cronOk(req: Request): boolean {
  const secret = process.env.CRON_SECRET
  const auth = req.headers.get('authorization') ?? ''
  if (!secret || secret.length < 16) return false
  const a = Buffer.from(auth)
  const b = Buffer.from(`Bearer ${secret}`)
  return a.length === b.length && timingSafeEqual(a, b)
}

/** Programador externo (Vercel Cron, Make o cron-job.org) con «Authorization: Bearer CRON_SECRET». */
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
