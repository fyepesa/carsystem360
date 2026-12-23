import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { badRequest, parseBody } from '@/lib/api'
import { requestRecovery } from '@/lib/clave'
import { clientIp, sharedRateLimit } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

const schema = z.object({ email: z.string({ error: 'Escriba su correo.' }).trim().toLowerCase().max(254).pipe(z.email({ error: 'Correo inválido.' })) })

/** Pide el enlace de recuperación. Responde lo mismo, y en el mismo tiempo, exista o no la cuenta. */
export async function POST(req: Request) {
  const p = await parseBody(req, schema)
  if (!p.ok) return p.response
  const rl = await sharedRateLimit(`clave-ip:${clientIp(req)}`, 6, 15 * 60_000)
  if (!rl.ok) return badRequest('Demasiadas solicitudes desde esta conexión. Espere unos minutos.', 429)
  const { email } = p.data
  after(async () => {
    try {
      if ((await sharedRateLimit(`clave-correo:${email}`, 3, 60 * 60_000)).ok) await requestRecovery(email)
    } catch (e) {
      console.error('No se pudo enviar la recuperación de contraseña', e)
    }
  })
  return NextResponse.json({ ok: true })
}
