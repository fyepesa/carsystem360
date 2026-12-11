import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'
import { MEDIOS_AUTORIZACION, consentOf, withConsent } from '@/lib/email-marketing-rules'
import { recordConsent } from '@/lib/privacidad'

export const dynamic = 'force-dynamic'

const schema = z.object({
  customerId: z.string().min(5).max(40),
  estado: z.enum(['autorizado', 'retirado']),
  correo: z.string().trim().toLowerCase().email({ message: 'Correo electrónico inválido.' }).max(120).optional().or(z.literal('').transform(() => undefined)),
  medio: z.enum(MEDIOS_AUTORIZACION, { error: 'Seleccione cómo autorizó el cliente.' }).optional(),
  soporte: z.string().trim().max(200).optional(),
})

/**
 * Registra (o retira) la autorización de un cliente para recibir promociones por correo.
 * La Ley 1581 exige poder probar la autorización: se guarda el medio, el soporte, quién la registró y cuándo.
 */
export async function POST(req: Request) {
  const g = await apiGuard('marketing.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  if (d.estado === 'autorizado' && (!d.medio || !d.soporte || d.soporte.length < 5)) {
    return badRequest('Indique el medio y el soporte de la autorización (p. ej. «Formulario F-12 del 3 de diciembre» o «WhatsApp del 3/12, 10:40 a. m.»).')
  }
  try {
    const c = await prisma.customer.findFirst({ where: { id: d.customerId, deletedAt: null }, select: { id: true, code: true, email: true, commPreferences: true } })
    if (!c) return badRequest('Cliente no encontrado.', 404)
    const email = d.correo ?? c.email
    if (d.estado === 'autorizado' && !email) return badRequest('Registre el correo del cliente para poder enviarle promociones.')
    if (d.estado === 'retirado' && consentOf(c.commPreferences, 'promociones') !== 'autorizado') return badRequest('Este cliente no tiene autorización vigente.')
    const fecha = new Date().toISOString().slice(0, 10)
    const nota = d.estado === 'autorizado' ? `${d.medio}, ${fecha}, registró ${g.user.name}` : `retiro registrado por ${g.user.name}, ${fecha}`
    await prisma.$transaction(async (tx) => {
      await tx.customer.update({
        where: { id: c.id },
        data: {
          commPreferences: withConsent(c.commPreferences, 'promociones', d.estado, nota),
          ...(d.estado === 'autorizado' ? { dataConsent: 'Sí', email } : {}),
        },
      })
      await recordConsent(tx, {
        customerId: c.id, purpose: 'PROMOCIONES', status: d.estado === 'autorizado' ? 'OTORGADA' : 'REVOCADA',
        channel: d.estado === 'autorizado' ? `Asesor: ${d.medio}` : 'Asesor (retiro)', evidence: d.soporte ?? null, recordedBy: { id: g.user.id, name: g.user.name },
      })
    })
    await audit(g.user, d.estado === 'autorizado' ? 'AUTORIZACION_PROMOCIONES' : 'RETIRO_PROMOCIONES', 'Customer', c.id, {
      cliente: c.code, medio: d.medio ?? null, soporte: d.soporte ?? null, correoCambiado: Boolean(d.correo && d.correo !== c.email),
    })
    return NextResponse.json({ message: d.estado === 'autorizado' ? `Autorización registrada para ${c.code}.` : `${c.code} ya no recibirá promociones.` })
  } catch (e) {
    return serverError('Error registrando autorización de promociones', e)
  }
}
