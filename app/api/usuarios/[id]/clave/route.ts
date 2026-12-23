import { NextResponse } from 'next/server'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, serverError } from '@/lib/api'
import { ADMIN_LINK_HOURS, createResetLink, sendResetEmail } from '@/lib/clave'
import { prisma } from '@/lib/db'
import { DEMO_LOCKED, isLockedDemo } from '@/lib/demo'

export const dynamic = 'force-dynamic'

/**
 * El administrador genera un enlace para que la persona defina su contraseña. No la conoce ni la elige, y la
 * contraseña actual sigue sirviendo hasta que se use el enlace.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('users.manage')
  if (!g.ok) return g.response
  const { id } = await params
  try {
    const u = await prisma.user.findUnique({ where: { id }, select: { id: true, name: true, email: true, roleCode: true, active: true, deletedAt: true } })
    if (!u || u.deletedAt) return badRequest('Usuario no encontrado.', 404)
    if (u.roleCode === 'ADMIN' && g.user.role !== 'ADMIN') return badRequest('Solo un Administrador puede restablecer la contraseña de otro Administrador.', 403)
    if (isLockedDemo(u.email)) return badRequest(DEMO_LOCKED, 403)
    // Con la contraseña de demostración, que es pública, nadie debe poder tomar la cuenta real de un administrador.
    if (u.roleCode === 'ADMIN' && isLockedDemo(g.user.email)) return badRequest('Desde una cuenta de demostración no se restablece la contraseña de un Administrador.', 403)
    if (!u.active) return badRequest('El usuario está inactivo. Actívelo antes de restablecer su contraseña.')
    const link = await createResetLink(g.user.companyId, u.id, ADMIN_LINK_HOURS * 60)
    const sent = await sendResetEmail(u, link, `${ADMIN_LINK_HOURS} horas`, true)
    await audit(g.user, 'ENLACE_CLAVE', 'User', u.id, { email: u.email, correoEnviado: sent })
    return NextResponse.json({ ok: true, link, sent, hours: ADMIN_LINK_HOURS })
  } catch (e) {
    return serverError('Error al generar el enlace de contraseña', e)
  }
}
