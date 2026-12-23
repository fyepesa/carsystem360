import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optDate, optText, parseBody, reqText, serverError } from '@/lib/api'
import { notifyUsers } from '@/lib/avisos-internos'
import { formatDate } from '@/lib/format'
import { colombiaDayRange, colombiaToday } from '@/lib/logistics'
import { can } from '@/lib/rbac'
import { canManageTask, followUpUsers, taskScope } from '@/lib/seguimiento'

export const dynamic = 'force-dynamic'

const schema = z.discriminatedUnion('accion', [
  z.object({
    accion: z.literal('CERRAR'),
    estado: z.enum(['COMPLETADA', 'CANCELADA'], { error: 'Seleccione si el seguimiento se hizo o ya no aplica.' }),
    resultado: reqText('El resultado', 500),
    proximo: optDate('Próximo seguimiento'),
  }),
  z.object({ accion: z.literal('REPROGRAMAR'), dueDate: optDate('Fecha'), assignedToId: optText(40) }),
], { error: 'Acción inválida.' })

/** Cierra o reprograma un seguimiento: su responsable, o quien asigna tareas (tasks.assign). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('crm.edit')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  const today = colombiaDayRange(colombiaToday()).from

  try {
    const t = await prisma.followUpTask.findFirst({
      where: { AND: [{ id }, taskScope(g.user)] },
      select: { id: true, title: true, description: true, status: true, priority: true, dueDate: true, customerId: true, quotationId: true, assignedToId: true },
    })
    if (!t) return badRequest('El seguimiento no existe o no está a su cargo.', 404)
    if (!canManageTask(g.user, t)) return badRequest('Solo el responsable o Coordinación pueden cambiar este seguimiento.', 403)
    if (t.status !== 'PENDIENTE') return badRequest('El seguimiento ya está cerrado.', 409)

    if (d.accion === 'CERRAR') {
      if (d.proximo && d.proximo < today) return badRequest('El próximo seguimiento no puede ser anterior a hoy.')
      const closed = await prisma.$transaction(async (tx) => {
        const r = await tx.followUpTask.updateMany({
          where: { id, status: 'PENDIENTE' },
          data: { status: d.estado, completedAt: new Date(), description: [t.description, `Resultado: ${d.resultado}`].filter(Boolean).join('\n') },
        })
        if (r.count && d.proximo) {
          await tx.followUpTask.create({ data: { title: t.title, dueDate: d.proximo, priority: t.priority, customerId: t.customerId, quotationId: t.quotationId, assignedToId: t.assignedToId, createdById: g.user.id, description: `Anterior: ${d.resultado}` } })
        }
        return r.count
      })
      if (!closed) return badRequest('El seguimiento ya está cerrado.', 409)
      await audit(g.user, 'CERRAR_SEGUIMIENTO', 'FollowUpTask', id, { estado: d.estado, proximo: d.proximo?.toISOString().slice(0, 10) ?? null })
      return NextResponse.json({ message: `Seguimiento cerrado${d.proximo ? `. El próximo queda para el ${formatDate(d.proximo)}` : ''}.` })
    }

    if (!d.dueDate) return badRequest('Indique la nueva fecha.')
    if (d.dueDate < today) return badRequest('La fecha no puede ser anterior a hoy.')
    const reassigned = d.assignedToId && d.assignedToId !== t.assignedToId ? d.assignedToId : null
    if (reassigned) {
      if (!can(g.user, 'tasks.assign')) return badRequest('No tiene permiso para asignar seguimientos a otra persona.', 403)
      if (!(await followUpUsers()).some((u) => u.id === reassigned)) return badRequest('La persona seleccionada no puede atender seguimientos.')
    }
    const r = await prisma.followUpTask.updateMany({ where: { id, status: 'PENDIENTE' }, data: { dueDate: d.dueDate, ...(reassigned ? { assignedToId: reassigned } : {}) } })
    if (!r.count) return badRequest('El seguimiento ya está cerrado.', 409)
    await audit(g.user, 'REPROGRAMAR_SEGUIMIENTO', 'FollowUpTask', id, { de: t.dueDate.toISOString().slice(0, 10), a: d.dueDate.toISOString().slice(0, 10), responsable: reassigned ?? t.assignedToId })
    if (reassigned && reassigned !== g.user.id) {
      await notifyUsers([reassigned], { type: 'SEGUIMIENTO', title: 'Nuevo seguimiento a su cargo', message: `${t.title} · para el ${formatDate(d.dueDate)}`, link: '/admin/clientes?vista=agenda' })
    }
    return NextResponse.json({ message: `Seguimiento reprogramado para el ${formatDate(d.dueDate)}.` })
  } catch (e) {
    return serverError('Error al actualizar seguimiento', e)
  }
}
