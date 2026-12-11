import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { audit } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { verifyUnsubscribe } from '@/lib/marketing'
import { withConsent } from '@/lib/email-marketing-rules'
import { recordConsentSafe, requestMeta } from '@/lib/privacidad'

export const dynamic = 'force-dynamic'

const schema = z.object({ c: z.string().min(5).max(40), t: z.string().min(10).max(64), tipo: z.enum(['seguimiento', 'promociones']).default('seguimiento'), m: z.string().regex(/^CMP-\d{1,4}$/).optional() })

/**
 * Baja con el enlace firmado del mensaje. tipo=seguimiento (recordatorios de cotización, por defecto) o
 * tipo=promociones (e-mail marketing): solo se retira la autorización de esa finalidad.
 */
export async function POST(req: Request) {
  const rl = rateLimit(`baja:${clientIp(req)}`, 10, 60_000)
  if (!rl.ok) return badRequest('Demasiados intentos. Intente en un minuto.', 429)
  // Baja de un clic desde Gmail/Outlook (RFC 8058): POST con «List-Unsubscribe=One-Click» y los datos en la URL.
  const oneClick = (req.headers.get('content-type') ?? '').includes('application/x-www-form-urlencoded')
  let data: z.infer<typeof schema>
  if (oneClick) {
    const q = new URL(req.url).searchParams
    const parsed = schema.safeParse({ c: q.get('c') ?? '', t: q.get('t') ?? '', tipo: q.get('tipo') ?? undefined, m: q.get('m') ?? undefined })
    if (!parsed.success) return badRequest('El enlace no es válido.')
    data = parsed.data
  } else {
    const body = await parseBody(req, schema)
    if (!body.ok) return body.response
    data = body.data
  }
  const { c, t, tipo, m } = data
  try {
    if (!verifyUnsubscribe(c, t)) return badRequest('El enlace no es válido.', 403)
    const customer = await prisma.customer.findUnique({ where: { id: c }, select: { id: true, code: true, commPreferences: true } })
    if (!customer) return badRequest('El enlace no es válido.', 404)
    const fecha = new Date().toISOString().slice(0, 10)
    await prisma.customer.update({ where: { id: c }, data: { commPreferences: withConsent(customer.commPreferences, tipo, 'retirado', `baja ${fecha}`) } })
    await recordConsentSafe(prisma, { customerId: c, purpose: tipo === 'promociones' ? 'PROMOCIONES' : 'SEGUIMIENTO', status: 'REVOCADA', channel: oneClick ? 'Enlace de baja (un clic del correo)' : 'Enlace de baja', evidence: m ? `Envío ${m}` : null, ...requestMeta(req) })
    // Baja desde un envío de e-mail marketing: se cuenta en las métricas de ese envío.
    if (tipo === 'promociones' && m) await prisma.integrationEvent.create({ data: { provider: 'email', eventType: 'email.baja', status: 'OK', reference: m, payload: { cliente: c } } })
    await audit(null, tipo === 'promociones' ? 'BAJA_PROMOCIONES' : 'BAJA_SEGUIMIENTO', 'Customer', c, { cliente: customer.code, ip: clientIp(req) })
    return NextResponse.json({
      message: tipo === 'promociones' ? 'Listo. No le enviaremos más ofertas ni promociones por correo.' : 'Listo. No le enviaremos más recordatorios comerciales.',
    })
  } catch (e) {
    return serverError('Error procesando baja', e)
  }
}
