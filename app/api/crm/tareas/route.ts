import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optDate, optText, parseBody, reqText, serverError } from '@/lib/api'
import { notifyUsers } from '@/lib/avisos-internos'
import { formatDate } from '@/lib/format'
import { colombiaDayRange, colombiaToday } from '@/lib/logistics'
import { can } from '@/lib/rbac'
import { crmScope, quoteScope } from '@/lib/scope'
import { followUpTitle, followUpUsers } from '@/lib/seguimiento'

export const dynamic = 'force-dynamic'

const schema = z.object({
  title: reqText('Qué hay que hacer', 160),
  description: optText(500),
  dueDate: optDate('Fecha'),
  priority: z.enum(['BAJA', 'MEDIA', 'ALTA'], { error: 'Prioridad inválida.' }).default('MEDIA'),
  customerId: optText(40),
  quotationId: optText(40),
  assignedToId: optText(40),
})

/** Crea un seguimiento (crm.edit). Sin tasks.assign solo se lo puede asignar uno mismo. */
export async function POST(req: Request) {
  const g = await apiGuard('crm.edit')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    if (!d.dueDate) return badRequest('Indique la fecha del seguimiento.')
    if (d.dueDate < colombiaDayRange(colombiaToday()).from) return badRequest('La fecha del seguimiento no puede ser anterior a hoy.')
    if (!d.customerId && !d.quotationId) return badRequest('Seleccione el cliente del seguimiento.')

    let customerId = d.customerId ?? null
    if (d.quotationId) {
      const q = await prisma.quotation.findFirst({ where: { AND: [{ id: d.quotationId }, quoteScope(g.user)] }, select: { customerId: true } })
      if (!q) return badRequest('La cotización no existe o no está a su cargo.', 404)
      customerId = q.customerId
    } else if (!(await prisma.customer.findFirst({ where: { AND: [{ id: d.customerId! }, crmScope(g.user)] }, select: { id: true } }))) {
      return badRequest('El cliente no existe o no está en su cartera.', 404)
    }

    const assignedToId = d.assignedToId ?? g.user.id
    let assignee = 'usted'
    if (assignedToId !== g.user.id) {
      if (!can(g.user, 'tasks.assign')) return badRequest('No tiene permiso para asignar seguimientos a otra persona.', 403)
      const u = (await followUpUsers()).find((x) => x.id === assignedToId)
      if (!u) return badRequest('La persona seleccionada no puede atender seguimientos.')
      assignee = u.name
    }

    const title = followUpTitle(d.title)
    const task = await prisma.followUpTask.create({
      data: { title, description: d.description ?? null, dueDate: d.dueDate, priority: d.priority, customerId, quotationId: d.quotationId ?? null, assignedToId, createdById: g.user.id },
      select: { id: true },
    })
    await audit(g.user, 'CREAR_SEGUIMIENTO', 'FollowUpTask', task.id, { vence: d.dueDate.toISOString().slice(0, 10), responsable: assignedToId })
    if (assignedToId !== g.user.id) {
      await notifyUsers([assignedToId], { type: 'SEGUIMIENTO', title: 'Nuevo seguimiento a su cargo', message: `${title} · para el ${formatDate(d.dueDate)}`, link: '/admin/clientes?vista=agenda' })
    }
    return NextResponse.json({ message: `Seguimiento programado para el ${formatDate(d.dueDate)}, a cargo de ${assignee}.` }, { status: 201 })
  } catch (e) {
    return serverError('Error al crear seguimiento', e)
  }
}
