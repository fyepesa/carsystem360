import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, reqText, serverError } from '@/lib/api'
import { isAdvisorScoped, ownEmployeeCode } from '@/lib/scope'

export const dynamic = 'force-dynamic'

const schema = z.object({ resolution: reqText('La resolución', 1000, 5) })

/** Cierra una PQR con su resolución (pqr.manage). El asesor solo cierra las suyas o las no asignadas. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('pqr.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response

  try {
    const r = await prisma.customerRequest.findUnique({ where: { id }, select: { id: true, code: true, status: true, date: true, responsibleCode: true } })
    if (!r) return badRequest('La PQR no existe.', 404)
    const own = await ownEmployeeCode(g.user)
    if (isAdvisorScoped(g.user) && r.responsibleCode && r.responsibleCode !== own) {
      return badRequest('Esta PQR está asignada a otro responsable.', 403)
    }
    if (r.status !== 'ABIERTA') return badRequest('La PQR ya está cerrada.', 409)
    const closedAt = new Date()
    const resolutionDays = Math.max(0, Math.round((closedAt.getTime() - r.date.getTime()) / 86400000))
    await prisma.customerRequest.update({
      where: { id },
      data: { status: 'CERRADA', resolution: body.data.resolution, closedAt, resolutionDays, responsibleCode: r.responsibleCode ?? own },
    })
    await audit(g.user, 'CERRAR_PQR', 'CustomerRequest', id, { codigo: r.code, diasResolucion: resolutionDays })
    return NextResponse.json({ message: `PQR ${r.code} cerrada en ${resolutionDays} día(s).` })
  } catch (e) {
    return serverError('Error cerrando PQR', e)
  }
}
