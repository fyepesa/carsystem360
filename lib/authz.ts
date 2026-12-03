// Verificación de sesión y permisos EN SERVIDOR (páginas y API). La UI nunca es la única barrera.
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma } from '@/lib/db';
import { hasPermission, isStaffRole, homeFor, applyRoleOverrides, sanitizeRoleOverrides, RBAC_SETTING_KEY, type PermissionCode } from '@/lib/rbac';

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  role: string;
  employeeCode: string | null;
  customerId: string | null;
}

type UserState = { status: 'anon' } | { status: 'inactive' } | { status: 'ok'; user: CurrentUser };

/**
 * Carga los permisos por rol que el administrador personalizó (parámetro rbac.permisos_por_rol).
 * Se ejecuta antes de cualquier verificación de permisos de la petición; si la lectura falla,
 * se conservan los últimos permisos cargados.
 */
export async function loadRoleOverrides(): Promise<void> {
  try {
    const s = await prisma.systemSetting.findUnique({ where: { key: RBAC_SETTING_KEY }, select: { value: true } });
    applyRoleOverrides(s ? sanitizeRoleOverrides(JSON.parse(s.value)) : {});
  } catch (e) {
    console.error('No se pudieron cargar los permisos por rol', e);
  }
}

/** Lee la sesión JWT y revalida contra la base de datos (usuario activo y rol vigente). */
export const getUserState = cache(async (): Promise<UserState> => {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return { status: 'anon' };
  const [u] = await Promise.all([
    prisma.user.findUnique({
      where: { id },
      select: { id: true, name: true, email: true, roleCode: true, employeeCode: true, customerId: true, active: true, deletedAt: true },
    }),
    loadRoleOverrides(),
  ]);
  if (!u) return { status: 'anon' };
  if (!u.active || u.deletedAt) return { status: 'inactive' };
  return {
    status: 'ok',
    user: { id: u.id, name: u.name ?? u.email, email: u.email, role: u.roleCode, employeeCode: u.employeeCode, customerId: u.customerId },
  };
});

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const s = await getUserState();
  return s.status === 'ok' ? s.user : null;
}

function loginUrl(reason: string, path?: string): string {
  const params = new URLSearchParams({ motivo: reason });
  if (path) params.set('callbackUrl', path);
  return `/login?${params.toString()}`;
}

/** Protege páginas del panel interno. */
export async function requireStaff(permission?: PermissionCode, path?: string): Promise<CurrentUser> {
  const s = await getUserState();
  if (s.status === 'anon') redirect(loginUrl('sesion', path));
  if (s.status === 'inactive') redirect(loginUrl('inactivo'));
  const user = s.user;
  if (!isStaffRole(user.role)) redirect(homeFor(user.role));
  if (permission && !hasPermission(user.role, permission)) redirect('/acceso-denegado');
  return user;
}

/** Protege el portal de clientes. */
export async function requireCustomer(): Promise<CurrentUser> {
  const s = await getUserState();
  if (s.status === 'anon') redirect(loginUrl('sesion', '/portal'));
  if (s.status === 'inactive') redirect(loginUrl('inactivo'));
  const user = s.user;
  if (!hasPermission(user.role, 'portal.own')) redirect(homeFor(user.role));
  return user;
}

/** Guardia para rutas API: 401 sin sesión, 403 sin permiso. */
export async function apiGuard(
  permission?: PermissionCode,
): Promise<{ ok: true; user: CurrentUser } | { ok: false; response: NextResponse }> {
  const s = await getUserState();
  if (s.status !== 'ok') {
    const msg = s.status === 'inactive' ? 'Usuario inactivo.' : 'Sesión no válida o expirada. Inicie sesión nuevamente.';
    return { ok: false, response: NextResponse.json({ error: msg }, { status: 401 }) };
  }
  if (permission && !hasPermission(s.user.role, permission)) {
    return { ok: false, response: NextResponse.json({ error: 'No tiene permiso para realizar esta acción.' }, { status: 403 }) };
  }
  return { ok: true, user: s.user };
}

export async function audit(user: CurrentUser | null, action: string, entity: string, entityId?: string, details?: Record<string, unknown>) {
  try {
    await prisma.auditLog.create({
      data: { userId: user?.id ?? null, userName: user?.name ?? null, action, entity, entityId: entityId ?? null, details: (details ?? undefined) as object | undefined },
    });
  } catch (e) {
    console.error('No se pudo registrar auditoría', e);
  }
}
