import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, reqText, serverError } from '@/lib/api'
import { isAdvisorScoped, ownEmployeeCode } from '@/lib/scope'

export const dynamic = 'force-dynamic'

const schema = z.object({ result: reqText('El resultado', 200, 3) })

/** Cierra una interacción abierta con su resultado (comms.manage). El asesor solo cierra las suyas o las no asignadas. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('comms.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response

  try {
    const it = await prisma.interaction.findUnique({ where: { id }, select: { id: true, code: true, status: true, advisorCode: true } })
    if (!it) return badRequest('La interacción no existe.', 404)
    const own = await ownEmployeeCode(g.user)
    if (isAdvisorScoped(g.user) && it.advisorCode && it.advisorCode !== own) {
      return badRequest('Esta interacción está asignada a otro asesor.', 403)
    }
    if (it.status !== 'ABIERTA') return badRequest('La interacción ya está cerrada.', 409)
    await prisma.interaction.update({
      where: { id },
      data: { status: 'CERRADA', result: body.data.result, advisorCode: it.advisorCode ?? own },
    })
    await audit(g.user, 'CERRAR_INTERACCION', 'Interaction', id, { codigo: it.code, resultado: body.data.result })
    return NextResponse.json({ message: `Interacción ${it.code} cerrada.` })
  } catch (e) {
    return serverError('Error cerrando interacción', e)
  }
}
