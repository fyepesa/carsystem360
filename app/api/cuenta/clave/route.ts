import { NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { z } from 'zod'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'
import { hashPassword, newPassword, revokeResetLinks } from '@/lib/clave'
import { prisma } from '@/lib/db'
import { DEMO_LOCKED, isLockedDemo } from '@/lib/demo'
import { sharedRateLimit } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

const schema = z.object({ actual: z.string({ error: 'Escriba su contraseña actual.' }).min(1, { message: 'Escriba su contraseña actual.' }).max(200), nueva: newPassword })

/** La persona cambia su propia contraseña. Cierra todas sus sesiones, incluida la actual. */
export async function PATCH(req: Request) {
  const g = await apiGuard()
  if (!g.ok) return g.response
  if (isLockedDemo(g.user.email)) return badRequest(DEMO_LOCKED, 403)
  const p = await parseBody(req, schema)
  if (!p.ok) return p.response
  const rl = await sharedRateLimit(`clave-cambio:${g.user.companyId}:${g.user.id}`, 8, 15 * 60_000)
  if (!rl.ok) return badRequest('Demasiados intentos. Espere unos minutos e intente de nuevo.', 429)
  try {
    const u = await prisma.user.findUnique({ where: { id: g.user.id }, select: { password: true } })
    if (!u?.password || !(await bcrypt.compare(p.data.actual, u.password))) return badRequest('La contraseña actual no es correcta.')
    if (p.data.actual === p.data.nueva) return badRequest('La contraseña nueva debe ser distinta de la actual.')
    await prisma.user.update({ where: { id: g.user.id }, data: { password: await hashPassword(p.data.nueva) } })
    await revokeResetLinks(g.user.companyId, g.user.id)
    await audit(g.user, 'CAMBIAR_CLAVE', 'User', g.user.id)
    return NextResponse.json({ ok: true, message: 'Contraseña actualizada.' })
  } catch (e) {
    return serverError('Error al cambiar la contraseña', e)
  }
}
