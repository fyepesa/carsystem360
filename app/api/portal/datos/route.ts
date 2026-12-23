import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, editText, parseBody, serverError } from '@/lib/api'
import { CUSTOMER_CHANNELS } from '@/lib/catalogs'
import { findDuplicateCustomer } from '@/lib/clientes'
import { sharedRateLimit } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

// Nombre, documento y correo identifican la cuenta y la facturación: los cambia el equipo, no el portal.
const schema = z.object({
  contactName: editText(120),
  phone: editText(30),
  city: editText(60),
  zone: editText(60),
  address: editText(160),
  preferredChannel: z.enum(['', ...CUSTOMER_CHANNELS], { error: 'Canal preferido inválido.' }).transform((v) => v || null).optional(),
})

/** El cliente actualiza sus datos de contacto (portal.own). */
export async function PATCH(req: Request) {
  const g = await apiGuard('portal.own')
  if (!g.ok) return g.response
  const id = g.user.customerId
  if (!id) return badRequest('Su cuenta no está vinculada a una ficha de cliente.', 403)
  const rl = await sharedRateLimit(`portal-datos:${g.user.id}`, 10, 60 * 60_000)
  if (!rl.ok) return badRequest(`Ha hecho muchos cambios seguidos. Intente de nuevo en ${Math.ceil(rl.retryAfterSec / 60)} min.`, 429)
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  try {
    const before = await prisma.customer.findFirst({ where: { id, deletedAt: null }, select: { code: true, contactName: true, phone: true, city: true, zone: true, address: true, preferredChannel: true } })
    if (!before) return badRequest('Su ficha de cliente no está disponible.', 403)
    const changed = (Object.keys(d) as (keyof typeof d)[]).filter((k) => d[k] !== undefined && d[k] !== before[k])
    if (!changed.length) return badRequest('No hay cambios por guardar.')
    // Las solicitudes públicas se asocian por teléfono: dos clientes no pueden compartirlo. No se dice de quién es.
    if (changed.includes('phone') && d.phone && (await findDuplicateCustomer({ phone: d.phone }, id))) {
      return badRequest('No fue posible usar ese teléfono. Comuníquese con nosotros para actualizarlo.', 409)
    }
    await prisma.customer.update({ where: { id }, data: Object.fromEntries(changed.map((k) => [k, d[k]])) })
    await audit(g.user, 'PORTAL_ACTUALIZAR_DATOS', 'Customer', id, { codigo: before.code, campos: changed })
    return NextResponse.json({ message: 'Sus datos quedaron actualizados.' })
  } catch (e) {
    return serverError('Error actualizando datos del portal', e)
  }
}
