import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api'
import { notifyPermission } from '@/lib/avisos-internos'
import { createWithSerial } from '@/lib/consecutivos'
import { PQR_TYPES } from '@/lib/catalogs'
import { sharedRateLimit } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

const schema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('COTIZACION'), description: reqText('El detalle de lo que necesita', 1000, 10) }),
  z.object({ kind: z.literal('PQR'), type: z.enum(PQR_TYPES, { error: 'Seleccione el tipo.' }), description: reqText('La descripción', 1000, 10) }),
  z.object({ kind: z.literal('REPETIR'), origen: z.enum(['PEDIDO', 'COTIZACION'], { error: 'Solicitud no válida.' }), id: reqText('El documento', 40), description: optText(500) }),
], { error: 'Solicitud no válida.' })

/**
 * Solicitudes del cliente desde el portal (portal.own). El cliente siempre es el de la sesión.
 * - COTIZACION → interacción ABIERTA "Solicitud de cotización" por "Portal web", sin asesor (la toma Atención).
 * - REPETIR → la misma solicitud, con los productos de un pedido o una cotización propios.
 * - PQR → PQR ABIERTA por "Portal web", prioridad media, límite 15 días, sin responsable.
 */
export async function POST(req: Request) {
  const g = await apiGuard('portal.own')
  if (!g.ok) return g.response
  if (!g.user.customerId) return badRequest('Su cuenta no está vinculada a una ficha de cliente.', 403)
  // 10 solicitudes por hora por cliente: evita que una cuenta del portal llene la bandeja de Atención.
  const rl = await sharedRateLimit(`portal:${g.user.id}`, 10, 60 * 60_000)
  if (!rl.ok) return badRequest(`Ha enviado muchas solicitudes seguidas. Intente de nuevo en ${Math.ceil(rl.retryAfterSec / 60)} min.`, 429)
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const customer = await prisma.customer.findFirst({ where: { id: g.user.customerId, deletedAt: null }, select: { id: true, code: true } })
    if (!customer) return badRequest('Su ficha de cliente no está disponible.', 403)
    const now = new Date()

    if (d.kind === 'COTIZACION' || d.kind === 'REPETIR') {
      let notes = d.description ?? ''
      if (d.kind === 'REPETIR') {
        const select = { number: true, items: { select: { description: true, quantity: true, product: { select: { sku: true } } } } } as const
        const source = d.origen === 'PEDIDO'
          ? await prisma.order.findFirst({ where: { id: d.id, customerId: customer.id }, select })
          : await prisma.quotation.findFirst({ where: { id: d.id, customerId: customer.id, deletedAt: null }, select })
        if (!source || !source.items.length) return badRequest('No encontramos los productos de ese documento.', 404)
        const lines = source.items.map((i) => `${i.quantity} × ${i.product.sku} ${i.description}`).join('; ')
        notes = [`${d.origen === 'PEDIDO' ? 'Repetir pedido' : 'Actualizar cotización'} ${source.number}: ${lines}`, d.description].filter(Boolean).join('. ').slice(0, 2000)
      }
      const created = await createWithSerial('interaccion', async (code, tx) => {
        return tx.interaction.create({
          data: {
            code, occurredAt: now, channel: 'Portal web', reason: 'Solicitud de cotización',
            customerId: customer.id, status: 'ABIERTA', notes, sourceFile: 'portal',
          },
          select: { id: true, code: true },
        })
      })
      await audit(g.user, 'PORTAL_SOLICITUD_COTIZACION', 'Interaction', created.id, { codigo: created.code, cliente: customer.code })
      await notifyPermission('comms.manage', { type: 'SOLICITUD_PORTAL', title: `Solicitud ${created.code} desde el portal`, message: `El cliente ${customer.code} pide una cotización.`, link: '/admin/atencion' })
      return NextResponse.json({ message: `Solicitud ${created.code} enviada. Un asesor le responderá por su canal preferido.` }, { status: 201 })
    }

    const created = await createWithSerial('pqr', async (code, tx) => {
      return tx.customerRequest.create({
        data: {
          code, date: now, customerId: customer.id, type: d.type, channel: 'Portal web',
          priority: 'MEDIA', description: d.description, status: 'ABIERTA', dueDate: new Date(now.getTime() + 15 * 86400000), sourceFile: 'portal',
        },
        select: { id: true, code: true },
      })
    })
    await audit(g.user, 'PORTAL_RADICAR_PQR', 'CustomerRequest', created.id, { codigo: created.code, cliente: customer.code, tipo: d.type })
    await notifyPermission('pqr.manage', { type: 'PQR_PORTAL', title: `${d.type} ${created.code} desde el portal`, message: `El cliente ${customer.code} radicó una ${d.type.toLowerCase()}. Plazo: 15 días.`, link: '/admin/pqr' })
    return NextResponse.json({ message: `${d.type} ${created.code} radicada. Le responderemos en máximo 15 días.` }, { status: 201 })
  } catch (e) {
    return serverError('Error registrando solicitud del portal', e)
  }
}
