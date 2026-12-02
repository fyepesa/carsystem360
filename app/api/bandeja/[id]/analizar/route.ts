import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, serverError } from '@/lib/api'
import { ownEmployeeCode } from '@/lib/scope'
import { rateLimit } from '@/lib/rate-limit'
import { analyzeInteraction } from '@/lib/ai-inbox'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Pide a la IA (o a las reglas, si no hay IA) urgencia y borrador para una solicitud abierta. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('comms.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const rl = rateLimit(`ia-bandeja:${g.user.id}`, 20, 60_000)
  if (!rl.ok) return badRequest(`Demasiados análisis seguidos. Intente en ${rl.retryAfterSec} s.`, 429)

  try {
    const i = await prisma.interaction.findUnique({ where: { id }, select: { status: true, advisorCode: true } })
    if (!i) return badRequest('La solicitud no existe.', 404)
    if (i.status !== 'ABIERTA') return badRequest('La solicitud ya fue respondida.', 409)
    if (g.user.role === 'ASESOR' && i.advisorCode && i.advisorCode !== (await ownEmployeeCode(g.user))) {
      return badRequest('La solicitud está asignada a otro asesor.', 403)
    }
    const r = await analyzeInteraction(id)
    if (!r) return badRequest('La solicitud no tiene producto asociado.', 409)
    await audit(g.user, 'IA_CLASIFICAR_SOLICITUD', 'Interaction', id, { codigo: r.codigo, urgencia: r.urgencia, proveedor: r.proveedor, alertas: r.alertas.length })
    return NextResponse.json({
      urgencia: r.urgencia, justificacion: r.justificacion, borrador: r.borrador, alertas: r.alertas, proveedor: r.proveedor, modelo: r.modelo,
      message: r.proveedor === 'reglas' ? 'IA no disponible: se aplicaron reglas y plantilla segura.' : `Analizada con ${r.proveedor}.`,
    })
  } catch (e) {
    return serverError('Error analizando solicitud', e)
  }
}
