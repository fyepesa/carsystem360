// Verificación de sesión y permisos EN SERVIDOR (páginas y API). La UI nunca es la única barrera.
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { NextResponse } from 'next/server';
import { auth } from '@/auth';
import { prisma, basePrisma } from '@/lib/db';
import { can, isStaffRole, homeFor, permissionsFor, sanitizeRoleOverrides, sanitizeModules, RBAC_SETTING_KEY, type AccessContext, type PermissionCode, type RoleOverrides } from '@/lib/rbac';
import { passwordStamp } from '@/lib/clave';
import { PRINCIPAL_ID } from '@/lib/plataforma/tenancy';

export interface CurrentUser {
  id: string;
  name: string;
  email: string;
  role: string;
  employeeCode: string | null;
  customerId: string | null;
  /** Empresa del usuario (multiempresa). La principal es 'principal'. */
  companyId: string;
  companyName: string;
  /** Permisos efectivos en su empresa: rol + personalización + módulos habilitados. */
  permissions: PermissionCode[];
  /** Módulos habilitados para su empresa. */
  modules: string[];
  /** Administrador de la plataforma: ADMIN de la empresa principal (aprueba empresas nuevas). */
  isPlatformAdmin: boolean;
}

type UserState = { status: 'anon' } | { status: 'inactive' } | { status: 'ok'; user: CurrentUser };

/** Permisos por rol que el administrador de la empresa personalizó (parámetro rbac.permisos_por_rol). */
export async function loadRoleOverrides(): Promise<RoleOverrides> {
  try {
    const s = await prisma.systemSetting.findUnique({ where: { key: RBAC_SETTING_KEY }, select: { value: true } });
    return s ? sanitizeRoleOverrides(JSON.parse(s.value)) : {};
  } catch (e) {
    console.error('No se pudieron cargar los permisos por rol', e);
    return {};
  }
}

/** Contexto de acceso de la empresa de la petición: permisos personalizados y módulos habilitados. */
export const getAccessContext = cache(async (): Promise<AccessContext & { companyId: string; companyName: string; active: boolean }> => {
  const session = await auth();
  const companyId = (session?.user as { companyId?: string } | undefined)?.companyId || PRINCIPAL_ID;
  const [overrides, company] = await Promise.all([
    loadRoleOverrides(),
    basePrisma.company
      .findUnique({ where: { id: companyId }, select: { tradeName: true, legalName: true, modules: true, status: true, isPrincipal: true } })
      .catch(() => null),
  ]);
  if (companyId === PRINCIPAL_ID) {
    // La principal conserva todos los módulos aunque su fila aún no exista (antes de la migración).
    return { companyId, companyName: company?.tradeName || company?.legalName || 'CarSystem360', overrides, modules: null, active: true };
  }
  return {
    companyId,
    companyName: company?.tradeName || company?.legalName || 'Empresa',
    overrides,
    modules: sanitizeModules(company?.modules ?? []),
    active: company?.status === 'APROBADA',
  };
});

/** Lee la sesión JWT y revalida contra la base de datos (usuario activo, rol vigente y empresa activa). */
export const getUserState = cache(async (): Promise<UserState> => {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return { status: 'anon' };
  const [u, ctx] = await Promise.all([
    prisma.user.findUnique({
      where: { id },
      select: { id: true, name: true, email: true, roleCode: true, employeeCode: true, customerId: true, active: true, deletedAt: true, password: true },
    }),
    getAccessContext(),
  ]);
  if (!u) return { status: 'anon' };
  // La contraseña cambió después de iniciar esta sesión. Las sesiones anteriores a este control no traen huella y vencen solas (8 horas).
  const stamp = session.user.stamp;
  if (stamp && stamp !== passwordStamp(u.password)) return { status: 'anon' };
  if (!u.active || u.deletedAt || !ctx.active) return { status: 'inactive' };
  const permissions = permissionsFor(u.roleCode, ctx);
  return {
    status: 'ok',
    user: {
      id: u.id,
      name: u.name ?? u.email,
      email: u.email,
      role: u.roleCode,
      employeeCode: u.employeeCode,
      customerId: u.customerId,
      companyId: ctx.companyId,
      companyName: ctx.companyName,
      permissions,
      modules: ctx.modules ? [...ctx.modules] : [],
      isPlatformAdmin: ctx.companyId === PRINCIPAL_ID && u.roleCode === 'ADMIN',
    },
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
  if (permission && !can(user, permission)) redirect('/acceso-denegado');
  return user;
}

/** Protege el portal de clientes. */
export async function requireCustomer(): Promise<CurrentUser> {
  const s = await getUserState();
  if (s.status === 'anon') redirect(loginUrl('sesion', '/portal'));
  if (s.status === 'inactive') redirect(loginUrl('inactivo'));
  const user = s.user;
  if (!can(user, 'portal.own')) redirect(homeFor(user.role));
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
  if (permission && !can(s.user, permission)) {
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

/** Guardia de las API de la plataforma: solo el administrador de la empresa principal. */
export async function apiPlatformGuard(): Promise<{ ok: true; user: CurrentUser } | { ok: false; response: NextResponse }> {
  const g = await apiGuard('users.manage');
  if (!g.ok) return g;
  if (!g.user.isPlatformAdmin) {
    return { ok: false, response: NextResponse.json({ error: 'Solo el administrador de la plataforma gestiona las empresas.' }, { status: 403 }) };
  }
  return g;
}
