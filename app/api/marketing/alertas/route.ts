import { NextResponse } from 'next/server'
import { apiGuard, audit } from '@/lib/authz'
import { serverError } from '@/lib/api'
import { checkRoasAlerts } from '@/lib/marketing'
import { cronOk } from '@/lib/cron'
import { forEachCompany } from '@/lib/plataforma/por-empresa'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Revisión diaria programada (vercel.json → schedules): un aviso por campaña cada 24 h como máximo. */
export async function GET(req: Request) {
  if (!cronOk(req)) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })
  try {
    return NextResponse.json({ empresas: await forEachCompany(() => checkRoasAlerts(false), 'marketing') })
  } catch (e) {
    return serverError('Error revisando el ROAS (programado)', e)
  }
}

/** Envía ya la alerta por correo de cada campaña con ROAS bajo el umbral (marketing.manage). */
export async function POST() {
  const g = await apiGuard('marketing.manage')
  if (!g.ok) return g.response
  try {
    const r = await checkRoasAlerts(true)
    await audit(g.user, 'ALERTA_ROAS', 'Campaign', undefined, { enviadas: r.enviadas })
    return NextResponse.json({
      message: r.enviadas.length ? `Alerta enviada al equipo de marketing por ${r.enviadas.join(', ')}.` : 'Ninguna campaña con inversión está por debajo del umbral.',
      ...r,
    })
  } catch (e) {
    return serverError('Error enviando alertas de ROAS', e)
  }
}
