import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, nextCode, optText, parseBody, reqText, serverError, withCodeRetry } from '@/lib/api'
import { PQR_CHANNELS, PQR_TYPES } from '@/lib/catalogs'
import { customerInScope, isAdvisorScoped, ownEmployeeCode } from '@/lib/scope'

export const dynamic = 'force-dynamic'

// En pqr.csv la fecha límite es siempre la fecha de radicación + 15 días.
const DUE_DAYS = 15

const schema = z.object({
  customerId: reqText('El cliente', 40, 1),
  type: z.enum(PQR_TYPES, { error: 'Seleccione el tipo.' }),
  channel: z.enum(PQR_CHANNELS, { error: 'Seleccione el canal.' }),
  priority: z.enum(['BAJA', 'MEDIA', 'ALTA'], { error: 'Seleccione la prioridad.' }),
  description: reqText('La descripción', 1000, 10),
  responsibleCode: optText(10),
})

/** Radica una PQR (pqr.manage). El asesor queda como responsable de lo que radica. */
export async function POST(req: Request) {
  const g = await apiGuard('pqr.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const customer = await customerInScope(g.user, d.customerId)
    if (!customer) return badRequest('El cliente seleccionado no existe o no está asignado a usted.', 403)
    let responsibleCode: string | null
    if (isAdvisorScoped(g.user)) {
      responsibleCode = await ownEmployeeCode(g.user)
    } else if (d.responsibleCode) {
      const e = await prisma.employee.findUnique({ where: { code: d.responsibleCode }, select: { code: true } })
      if (!e) return badRequest('El responsable seleccionado no existe.')
      responsibleCode = e.code
    } else {
      responsibleCode = null
    }
    const date = new Date()
    const created = await withCodeRetry(async () => {
      const codes = await prisma.customerRequest.findMany({ select: { code: true } })
      const code = nextCode(codes.map((c) => c.code), 'PQR-', 2)
      return prisma.customerRequest.create({
        data: {
          code, date, customerId: customer.id, type: d.type, channel: d.channel, priority: d.priority, description: d.description,
          status: 'ABIERTA', responsibleCode, dueDate: new Date(date.getTime() + DUE_DAYS * 86400000), sourceFile: 'crm',
        },
        select: { id: true, code: true },
      })
    })
    await audit(g.user, 'CREAR_PQR', 'CustomerRequest', created.id, { codigo: created.code, cliente: customer.code, tipo: d.type, prioridad: d.priority })
    return NextResponse.json({ message: `${d.type} ${created.code} radicada para ${customer.code}. Fecha límite: ${DUE_DAYS} días.` }, { status: 201 })
  } catch (e) {
    return serverError('Error radicando PQR', e)
  }
}
