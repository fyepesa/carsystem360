import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { linkCode, verifyClick } from '@/lib/email-marketing'
import { publicBase } from '@/lib/marketing'

export const dynamic = 'force-dynamic'

/**
 * Enlace del botón de los correos de e-mail marketing: registra el clic (único por cliente y envío)
 * y lleva al catálogo con el código del envío, para que la solicitud quede atribuida.
 * Si algo falla, igual redirige al catálogo: el cliente nunca ve un error.
 */
export async function GET(req: Request) {
  const url = new URL(req.url)
  const m = (url.searchParams.get('m') ?? '').slice(0, 20)
  const u = (url.searchParams.get('u') ?? '').slice(0, 40)
  const t = (url.searchParams.get('t') ?? '').slice(0, 64)
  const valid = /^CMP-\d{1,4}$/.test(m)
  const destino = `${await publicBase()}/catalogo${valid ? `?c=${encodeURIComponent(linkCode(m))}` : ''}`
  try {
    if (valid && u && t && rateLimit(`clic:${clientIp(req)}`, 30, 60_000).ok && verifyClick(m, u, t)) {
      const ya = await prisma.integrationEvent.findFirst({ where: { provider: 'email', eventType: 'email.clic', reference: m, payload: { path: ['cliente'], equals: u } }, select: { id: true } })
      if (!ya) {
        await prisma.integrationEvent.create({ data: { provider: 'email', eventType: 'email.clic', status: 'OK', reference: m, payload: { cliente: u } } })
        // clicks puede venir nulo en campañas antiguas: COALESCE evita que el incremento quede en nulo.
        await prisma.$executeRaw`UPDATE "Campaign" SET clicks = COALESCE(clicks, 0) + 1 WHERE code = ${m}`
      }
    }
  } catch (e) {
    console.error('No se pudo registrar el clic del correo', e)
  }
  return NextResponse.redirect(destino, 302)
}
