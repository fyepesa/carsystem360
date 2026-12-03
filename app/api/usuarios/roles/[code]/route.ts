import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit, loadRoleOverrides } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'
import {
  ASSIGNABLE_PERMISSIONS,
  RBAC_SETTING_KEY,
  ROLES,
  defaultPermissionsFor,
  isEditableRole,
  permissionsFor,
  sanitizeRoleOverrides,
  validateRolePermissions,
  type PermissionCode,
} from '@/lib/rbac'

export const dynamic = 'force-dynamic'

const schema = z.union([
  z.object({ permisos: z.array(z.string().max(60)).max(ASSIGNABLE_PERMISSIONS.length) }),
  z.object({ restablecer: z.literal(true) }),
])

/**
 * Cambia los permisos de un rol interno (solo el rol Administrador, con users.manage).
 * El rol Administrador y el rol Cliente no se editan. Cada cambio queda en auditoría con lo agregado y lo quitado.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const g = await apiGuard('users.manage')
  if (!g.ok) return g.response
  if (g.user.role !== 'ADMIN') return badRequest('Solo el rol Administrador puede cambiar los permisos de los roles.', 403)
  const { code } = await params
  if (!isEditableRole(code)) return badRequest('Ese rol no se puede editar: el Administrador y el Cliente tienen permisos fijos.', 403)
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response

  const data = body.data
  const reset = 'restablecer' in data
  const requested: string[] = 'permisos' in data ? [...new Set(data.permisos)] : defaultPermissionsFor(code)
  const invalid = validateRolePermissions(code, requested)
  if (invalid) return badRequest(invalid)
  const next = ASSIGNABLE_PERMISSIONS.filter((p: PermissionCode) => requested.includes(p))

  try {
    const current = await prisma.systemSetting.findUnique({ where: { key: RBAC_SETTING_KEY }, select: { value: true } })
    let stored: Record<string, PermissionCode[]> = {}
    try {
      stored = current ? (sanitizeRoleOverrides(JSON.parse(current.value)) as Record<string, PermissionCode[]>) : {}
    } catch {
      stored = {}
    }
    const before = permissionsFor(code)
    const added = next.filter((p) => !before.includes(p))
    const removed = before.filter((p) => !next.includes(p))
    if (!added.length && !removed.length && (reset ? !stored[code] : true)) {
      return NextResponse.json({ message: 'Sin cambios.' })
    }

    if (reset) delete stored[code]
    else stored[code] = next
    const value = JSON.stringify(stored)
    await prisma.systemSetting.upsert({
      where: { key: RBAC_SETTING_KEY },
      update: { value },
      create: { key: RBAC_SETTING_KEY, value, description: 'Permisos por rol personalizados desde Usuarios y Roles (no editar a mano).' },
    })
    await loadRoleOverrides()
    await audit(g.user, reset ? 'RESTABLECER_PERMISOS_ROL' : 'CAMBIAR_PERMISOS_ROL', 'Role', code, {
      agregados: added,
      quitados: removed,
      total: next.length,
    })
    const name = ROLES[code].name
    const msg = reset
      ? `Permisos de ${name} restablecidos a los predeterminados (${next.length}).`
      : `Permisos de ${name} guardados: ${added.length} agregado(s), ${removed.length} quitado(s). Aplican desde la próxima página que abran sus usuarios.`
    return NextResponse.json({ message: msg, permisos: next })
  } catch (e) {
    return serverError('Error guardando permisos del rol', e)
  }
}
