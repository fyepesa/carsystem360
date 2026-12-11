import { NextResponse } from 'next/server'
import { apiGuard, audit } from '@/lib/authz'
import { serverError } from '@/lib/api'
import { cronOk } from '@/lib/cron'
import { revisarErrores } from '@/lib/monitoreo'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Revisión programada cada hora (vercel.json → schedules): alerta por correo y campana si hubo errores. */
export async function GET(req: Request) {
  if (!cronOk(req)) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })
  try {
    return NextResponse.json(await revisarErrores())
  } catch (e) {
    return serverError('Error en la revisión programada de errores', e)
  }
}

/** Revisa ya y envía el aviso si hay errores nuevos (settings.manage). */
export async function POST() {
  const g = await apiGuard('settings.manage')
  if (!g.ok) return g.response
  try {
    const r = await revisarErrores()
    await audit(g.user, 'REVISION_ERRORES', 'Monitoreo', undefined, { ...r })
    return NextResponse.json({
      message: r.nuevos
        ? `Se avisó de ${r.nuevos} error(es) en ${r.grupos} grupo(s). Correo: ${r.correo}.`
        : 'No hay errores nuevos desde el último aviso.',
      ...r,
    })
  } catch (e) {
    return serverError('Error revisando errores', e)
  }
}
