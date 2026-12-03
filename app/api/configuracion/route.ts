import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api'
import { validateSetting } from '@/lib/settings'

export const dynamic = 'force-dynamic'

const schema = z.object({
  key: reqText('La clave', 60, 3).regex(/^[a-z0-9_.]+$/, { message: 'La clave solo admite minúsculas, números, punto y guion bajo.' }),
  value: reqText('El valor', 300, 1),
  description: optText(200),
})

/** Crea un parámetro del sistema (settings.manage). */
export async function POST(req: Request) {
  const g = await apiGuard('settings.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  if (d.key.startsWith('rbac.')) return badRequest('Los permisos por rol se cambian en Usuarios y Roles.', 403)
  const invalid = validateSetting(d.key, d.value)
  if (invalid) return badRequest(invalid)

  try {
    const exists = await prisma.systemSetting.findUnique({ where: { key: d.key }, select: { key: true } })
    if (exists) return badRequest(`El parámetro "${d.key}" ya existe; use Editar.`, 409)
    await prisma.systemSetting.create({ data: { key: d.key, value: d.value, description: d.description ?? null } })
    await audit(g.user, 'CREAR_PARAMETRO', 'SystemSetting', d.key, { valor: d.value })
    return NextResponse.json({ message: `Parámetro ${d.key} creado.` }, { status: 201 })
  } catch (e) {
    return serverError('Error creando parámetro', e)
  }
}
