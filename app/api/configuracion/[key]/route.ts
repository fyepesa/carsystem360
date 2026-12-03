import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api'
import { validateSetting } from '@/lib/settings'

export const dynamic = 'force-dynamic'

const schema = z.object({ value: reqText('El valor', 300, 1), description: optText(200) })

/** Edita el valor de un parámetro existente (settings.manage). Queda en auditoría con valor anterior y nuevo. */
export async function PATCH(req: Request, { params }: { params: Promise<{ key: string }> }) {
  const g = await apiGuard('settings.manage')
  if (!g.ok) return g.response
  const { key: rawKey } = await params
  const key = decodeURIComponent(rawKey)
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  if (key.startsWith('rbac.')) return badRequest('Los permisos por rol se cambian en Usuarios y Roles.', 403)
  const invalid = validateSetting(key, d.value)
  if (invalid) return badRequest(invalid)

  try {
    const current = await prisma.systemSetting.findUnique({ where: { key } })
    if (!current) return badRequest('El parámetro no existe.', 404)
    if (current.value === d.value && (d.description === undefined || d.description === current.description)) {
      return NextResponse.json({ message: 'Sin cambios.' })
    }
    await prisma.systemSetting.update({
      where: { key },
      data: { value: d.value, ...(d.description !== undefined ? { description: d.description } : {}) },
    })
    await audit(g.user, 'EDITAR_PARAMETRO', 'SystemSetting', key, { anterior: current.value, nuevo: d.value })
    return NextResponse.json({ message: `Parámetro ${key} actualizado.` })
  } catch (e) {
    return serverError('Error editando parámetro', e)
  }
}
