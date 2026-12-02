import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, nextCode, optText, parseBody, reqText, serverError, withCodeRetry } from '@/lib/api'
import { CONTACT_ORIGINS, INTERACTION_CHANNELS, INTERACTION_REASONS } from '@/lib/catalogs'
import { customerInScope, ownEmployeeCode } from '@/lib/scope'

export const dynamic = 'force-dynamic'

const schema = z.object({
  channel: z.enum(INTERACTION_CHANNELS, { error: 'Seleccione el canal.' }),
  reason: z.enum(INTERACTION_REASONS, { error: 'Seleccione el motivo.' }),
  customerId: optText(40),
  contactOrigin: z.enum(CONTACT_ORIGINS).optional().or(z.literal('').transform(() => undefined)),
  status: z.enum(['ABIERTA', 'CERRADA'], { error: 'Seleccione el estado.' }),
  result: optText(200),
  notes: reqText('El detalle de la interacción', 1000, 5),
})

/** Registra una interacción con un cliente o contacto no identificado (comms.manage). */
export async function POST(req: Request) {
  const g = await apiGuard('comms.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    let customer: { id: string; code: string } | null = null
    if (d.customerId) {
      customer = await customerInScope(g.user, d.customerId)
      if (!customer) return badRequest('El cliente seleccionado no existe o no está asignado a usted.', 403)
    }
    const advisorCode = await ownEmployeeCode(g.user)
    const created = await withCodeRetry(async () => {
      const codes = await prisma.interaction.findMany({ select: { code: true } })
      const code = nextCode(codes.map((c) => c.code), 'I', 4)
      return prisma.interaction.create({
        data: {
          code,
          occurredAt: new Date(),
          channel: d.channel,
          reason: d.reason,
          customerId: customer?.id ?? null,
          contactOrigin: d.contactOrigin ?? null,
          advisorCode,
          status: d.status,
          result: d.result ?? null,
          notes: d.notes,
          sourceFile: 'crm',
        },
        select: { id: true, code: true },
      })
    })
    await audit(g.user, 'CREAR_INTERACCION', 'Interaction', created.id, { codigo: created.code, cliente: customer?.code ?? 'Contacto no identificado', canal: d.channel, motivo: d.reason })
    return NextResponse.json(
      { message: `Interacción ${created.code} registrada${customer ? ` para ${customer.code}` : ' como contacto no identificado'}.` },
      { status: 201 },
    )
  } catch (e) {
    return serverError('Error registrando interacción', e)
  }
}
