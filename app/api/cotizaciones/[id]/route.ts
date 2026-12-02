import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, serverError } from '@/lib/api'
import { QUOTATION_SETTABLE } from '@/lib/catalogs'
import { ownEmployeeCode } from '@/lib/scope'

export const dynamic = 'force-dynamic'

const schema = z.object({
  status: z.enum(QUOTATION_SETTABLE, { error: 'Seleccione un estado válido.' }),
  note: optText(300),
})

/** Cambia el estado de una cotización (quotes.edit). El asesor solo sobre las suyas. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('quotes.edit')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const q = await prisma.quotation.findFirst({ where: { id, deletedAt: null }, select: { id: true, number: true, status: true, advisorCode: true } })
    if (!q) return badRequest('La cotización no existe.', 404)
    if (q.status === 'CONVERTIDA') return badRequest('La cotización ya fue convertida en pedido; no se puede cambiar su estado.', 409)
    if (g.user.role === 'ASESOR') {
      const code = await ownEmployeeCode(g.user)
      if (!q.advisorCode || q.advisorCode !== code) return badRequest('Solo puede modificar sus propias cotizaciones.', 403)
    }
    if (q.status === d.status) return badRequest('La cotización ya está en ese estado.')

    await prisma.$transaction([
      prisma.quotation.update({ where: { id }, data: { status: d.status as never } }),
      prisma.quotationStatusHistory.create({ data: { quotationId: id, fromStatus: q.status as never, toStatus: d.status as never, note: d.note ?? null, userId: g.user.id, userName: g.user.name } }),
    ])
    await audit(g.user, 'CAMBIAR_ESTADO_COTIZACION', 'Quotation', id, { numero: q.number, de: q.status, a: d.status })
    return NextResponse.json({ message: `Cotización ${q.number} ahora está ${d.status}.` })
  } catch (e) {
    return serverError('Error cambiando estado de cotización', e)
  }
}
