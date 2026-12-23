import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api'
import { notifyUsers } from '@/lib/avisos-internos'
import { MANUAL_TASK_WHERE, OPEN_QUOTE_STATUS } from '@/lib/filtros'
import { can } from '@/lib/rbac'
import { followUpUsers } from '@/lib/seguimiento'

export const dynamic = 'force-dynamic'

const schema = z.object({ asesor: reqText('El asesor', 40, 1), nota: optText(300) })

/** Pasa una cotización abierta a otro asesor, con sus seguimientos pendientes (quotes.edit y quotes.view_all). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('quotes.edit')
  if (!g.ok) return g.response
  if (!can(g.user, 'quotes.view_all')) return badRequest('No tiene permiso para reasignar cotizaciones.', 403)
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const { asesor, nota } = body.data

  try {
    const [q, users] = await Promise.all([
      prisma.quotation.findFirst({ where: { id, deletedAt: null, isHistorical: false }, select: { number: true, status: true, advisorCode: true, advisor: { select: { label: true, user: { select: { id: true } } } } } }),
      followUpUsers(),
    ])
    if (!q) return badRequest('La cotización no existe.', 404)
    if (!(OPEN_QUOTE_STATUS as readonly string[]).includes(q.status)) return badRequest('Solo se reasignan cotizaciones abiertas.', 409)
    const next = users.find((u) => u.employeeCode === asesor)
    if (!next) return badRequest('El asesor no existe o no está activo.')
    if (q.advisorCode === asesor) return badRequest(`La cotización ya está a cargo de ${next.name}.`)

    const ok = await prisma.$transaction(async (tx) => {
      const r = await tx.quotation.updateMany({ where: { id, advisorCode: q.advisorCode, status: q.status }, data: { advisorCode: asesor } })
      if (!r.count) return false
      await tx.quotationStatusHistory.create({ data: { quotationId: id, fromStatus: q.status, toStatus: q.status, note: `Reasignada de ${q.advisor?.label ?? 'sin asesor'} a ${next.name}${nota ? `: ${nota}` : ''}`, userId: g.user.id, userName: g.user.name } })
      const from = q.advisor?.user?.id
      if (from) await tx.followUpTask.updateMany({ where: { quotationId: id, status: 'PENDIENTE', assignedToId: from, ...MANUAL_TASK_WHERE }, data: { assignedToId: next.id } })
      return true
    })
    if (!ok) return badRequest('La cotización cambió mientras la reasignaba. Actualice la página.', 409)
    await audit(g.user, 'REASIGNAR_COTIZACION', 'Quotation', id, { numero: q.number, de: q.advisorCode, a: asesor })
    await notifyUsers([next.id].filter((x) => x !== g.user.id), { type: 'COTIZACION_ASIGNADA', title: `Cotización ${q.number} a su cargo`, message: nota ?? 'Coordinación se la asignó. Revise el detalle y contacte al cliente.', link: '/admin/cotizaciones' })
    return NextResponse.json({ message: `Cotización ${q.number} asignada a ${next.name}.` })
  } catch (e) {
    return serverError('Error reasignando cotización', e)
  }
}
