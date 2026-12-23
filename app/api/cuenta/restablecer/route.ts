import { NextResponse } from 'next/server'
import { z } from 'zod'
import { badRequest, parseBody, serverError } from '@/lib/api'
import { newPassword, resetWithToken } from '@/lib/clave'
import { clientIp, sharedRateLimit } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

const schema = z.object({ token: z.string({ error: 'El enlace no es válido.' }).min(20, { message: 'El enlace no es válido.' }).max(100), password: newPassword })

/** Define la contraseña con el enlace de un solo uso. */
export async function POST(req: Request) {
  const p = await parseBody(req, schema)
  if (!p.ok) return p.response
  const rl = await sharedRateLimit(`clave-enlace:${clientIp(req)}`, 10, 15 * 60_000)
  if (!rl.ok) return badRequest('Demasiados intentos. Espere unos minutos e intente de nuevo.', 429)
  try {
    if (!(await resetWithToken(p.data.token, p.data.password))) return badRequest('El enlace venció o ya se usó. Pida uno nuevo.', 410)
    return NextResponse.json({ ok: true })
  } catch (e) {
    return serverError('Error al restablecer la contraseña', e)
  }
}
