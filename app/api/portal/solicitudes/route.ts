import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, nextCode, parseBody, reqText, serverError, withCodeRetry } from '@/lib/api'
import { PQR_TYPES } from '@/lib/catalogs'

export const dynamic = 'force-dynamic'

const schema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('COTIZACION'), description: reqText('El detalle de lo que necesita', 1000, 10) }),
  z.object({ kind: z.literal('PQR'), type: z.enum(PQR_TYPES, { error: 'Seleccione el tipo.' }), description: reqText('La descripción', 1000, 10) }),
], { error: 'Solicitud no válida.' })

/**
 * Solicitudes del cliente desde el portal (portal.own). El cliente siempre es el de la sesión.
 * - COTIZACION → interacción ABIERTA "Solicitud de cotización" por "Portal web", sin asesor (la toma Atención).
 * - PQR → PQR ABIERTA por "Portal web", prioridad media, límite 15 días, sin responsable.
 */
export async function POST(req: Request) {
  const g = await apiGuard('portal.own')
  if (!g.ok) return g.response
  if (!g.user.customerId) return badRequest('Su cuenta no está vinculada a una ficha de cliente.', 403)
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const customer = await prisma.customer.findFirst({ where: { id: g.user.customerId, deletedAt: null }, select: { id: true, code: true } })
    if (!customer) return badRequest('Su ficha de cliente no está disponible.', 403)
    const now = new Date()

    if (d.kind === 'COTIZACION') {
      const created = await withCodeRetry(async () => {
        const codes = await prisma.interaction.findMany({ select: { code: true } })
        return prisma.interaction.create({
          data: {
            code: nextCode(codes.map((c) => c.code), 'I', 4), occurredAt: now, channel: 'Portal web', reason: 'Solicitud de cotización',
            customerId: customer.id, status: 'ABIERTA', notes: d.description, sourceFile: 'portal',
          },
          select: { id: true, code: true },
        })
      })
      await audit(g.user, 'PORTAL_SOLICITUD_COTIZACION', 'Interaction', created.id, { codigo: created.code, cliente: customer.code })
      return NextResponse.json({ message: `Solicitud ${created.code} enviada. Un asesor le responderá por su canal preferido.` }, { status: 201 })
    }

    const created = await withCodeRetry(async () => {
      const codes = await prisma.customerRequest.findMany({ select: { code: true } })
      return prisma.customerRequest.create({
        data: {
          code: nextCode(codes.map((c) => c.code), 'PQR-', 2), date: now, customerId: customer.id, type: d.type, channel: 'Portal web',
          priority: 'MEDIA', description: d.description, status: 'ABIERTA', dueDate: new Date(now.getTime() + 15 * 86400000), sourceFile: 'portal',
        },
        select: { id: true, code: true },
      })
    })
    await audit(g.user, 'PORTAL_RADICAR_PQR', 'CustomerRequest', created.id, { codigo: created.code, cliente: customer.code, tipo: d.type })
    return NextResponse.json({ message: `${d.type} ${created.code} radicada. Le responderemos en máximo 15 días.` }, { status: 201 })
  } catch (e) {
    return serverError('Error registrando solicitud del portal', e)
  }
}
