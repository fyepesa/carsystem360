import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { audit } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { verifyUnsubscribe } from '@/lib/marketing'

export const dynamic = 'force-dynamic'

const schema = z.object({ c: z.string().min(5).max(40), t: z.string().min(10).max(64) })

/** Baja de recordatorios: el enlace firmado del mensaje retira la autorización de seguimiento comercial. */
export async function POST(req: Request) {
  const rl = rateLimit(`baja:${clientIp(req)}`, 10, 60_000)
  if (!rl.ok) return badRequest('Demasiados intentos. Intente en un minuto.', 429)
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const { c, t } = body.data
  try {
    if (!verifyUnsubscribe(c, t)) return badRequest('El enlace no es válido.', 403)
    const customer = await prisma.customer.findUnique({ where: { id: c }, select: { id: true, code: true } })
    if (!customer) return badRequest('El enlace no es válido.', 404)
    const fecha = new Date().toISOString().slice(0, 10)
    await prisma.customer.update({ where: { id: c }, data: { commPreferences: `Seguimiento comercial: retirado (baja ${fecha})` } })
    await audit(null, 'BAJA_SEGUIMIENTO', 'Customer', c, { cliente: customer.code, ip: clientIp(req) })
    return NextResponse.json({ message: 'Listo. No le enviaremos más recordatorios comerciales.' })
  } catch (e) {
    return serverError('Error procesando baja', e)
  }
}
