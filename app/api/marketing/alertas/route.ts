import { NextResponse } from 'next/server'
import { apiGuard, audit } from '@/lib/authz'
import { serverError } from '@/lib/api'
import { checkRoasAlerts } from '@/lib/marketing'

export const dynamic = 'force-dynamic'

/** Envía ya a Make la alerta de cada campaña con ROAS bajo el umbral (marketing.manage). */
export async function POST() {
  const g = await apiGuard('marketing.manage')
  if (!g.ok) return g.response
  try {
    const r = await checkRoasAlerts(true)
    await audit(g.user, 'ALERTA_ROAS', 'Campaign', undefined, { enviadas: r.enviadas })
    return NextResponse.json({
      message: r.enviadas.length ? `Alerta enviada a Make por ${r.enviadas.join(', ')}.` : 'Ninguna campaña con inversión está por debajo del umbral.',
      ...r,
    })
  } catch (e) {
    return serverError('Error enviando alertas de ROAS', e)
  }
}
