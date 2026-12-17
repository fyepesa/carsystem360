import type { Metadata } from 'next'
import Link from 'next/link'
import { KeyRound, ShieldCheck, Users } from 'lucide-react'
import { getAccessContext, requireStaff } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { ASSIGNABLE_PERMISSIONS, EDITABLE_ROLES, PERMISSIONS, ROLES, ROLE_CODES, defaultPermissionsFor, can, isCustomized, permissionsFor, roleName, type RoleCode } from '@/lib/rbac'
import { RolePermissionsEditor, type PermGroup } from '@/components/admin/role-permissions-editor'
import { formatDateTime, initials } from '@/lib/format'
import { ActionDialog } from '@/components/admin/action-dialog'
import { EmpresasTab } from '@/components/admin/plataforma/empresas-tab'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Usuarios y Roles' }

function Tabs({ active }: { active: 'usuarios' | 'empresas' }) {
  const tabs = [
    { id: 'usuarios', label: 'Usuarios y roles', href: '/admin/usuarios' },
    { id: 'empresas', label: 'Empresas (multiempresa)', href: '/admin/usuarios?vista=empresas' },
  ] as const
  return (
    <nav aria-label="Vistas de Usuarios y Roles" className="flex flex-wrap gap-2">
      {tabs.map((t) => (
        <Link
          key={t.id}
          href={t.href}
          aria-current={active === t.id ? 'page' : undefined}
          className={`rounded-full border px-4 py-1.5 text-sm font-medium transition ${active === t.id ? 'border-transparent bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  )
}

export default async function UsuariosPage({ searchParams }: { searchParams: Promise<{ vista?: string; filtro?: string; empresa?: string }> }) {
  const me = await requireStaff('users.view', '/admin/usuarios')
  const sp = (await searchParams) ?? {}
  // Pestaña Empresas: solo el administrador de la plataforma (Administrador de la empresa principal).
  if (sp.vista === 'empresas' && me.isPlatformAdmin) {
    return (
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        <section className="surface-card flex flex-col gap-4 p-6 sm:flex-row sm:items-center">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-navy text-white shadow-sm dark:bg-electric">
            <ShieldCheck className="h-6 w-6" />
          </span>
          <div className="flex-1">
            <h1 className="text-2xl font-bold tracking-tight">Usuarios y Roles</h1>
            <p className="mt-1 text-sm text-muted-foreground">Empresas de la plataforma: revise las solicitudes de registro, apruébelas y defina sus módulos.</p>
          </div>
        </section>
        <Tabs active="empresas" />
        <EmpresasTab filtro={sp.filtro} empresaId={sp.empresa} />
      </div>
    )
  }
  const canManage = can(me, 'users.manage')
  const access = await getAccessContext()
  // El editor muestra lo personalizado sin recortar por módulos (así no se pierde al reactivar un módulo).
  const own = { overrides: access.overrides }
  // Solo el Administrador cambia permisos de roles (la API lo vuelve a exigir).
  const canEditRoles = canManage && me.role === 'ADMIN'
  const permGroups: PermGroup[] = []
  for (const code of ASSIGNABLE_PERMISSIONS) {
    const { module, description } = PERMISSIONS[code]
    let g = permGroups.find((x) => x.module === module)
    if (!g) permGroups.push((g = { module, items: [] }))
    g.items.push({ code, description })
  }

  let users: {
    id: string
    name: string | null
    email: string
    roleCode: string
    active: boolean
    lastLoginAt: Date | null
    employeeCode: string | null
    customer: { name: string } | null
  }[] = []
  let loadError = false
  try {
    users = await prisma.user.findMany({
      where: { deletedAt: null, NOT: { email: { endsWith: '@example.com' } } },
      orderBy: [{ roleCode: 'asc' }, { email: 'asc' }],
      take: 200,
      select: {
        id: true,
        name: true,
        email: true,
        roleCode: true,
        active: true,
        lastLoginAt: true,
        employeeCode: true,
        customer: { select: { name: true } },
      },
    })
  } catch (e) {
    console.error('No se pudo cargar la lista de usuarios', e)
    loadError = true
  }

  let employees: { code: string; label: string }[] = []
  let freeCustomers: { code: string; name: string }[] = []
  if (canManage) {
    try {
      ;[employees, freeCustomers] = await Promise.all([
        prisma.employee.findMany({ where: { user: null }, orderBy: { code: 'asc' }, select: { code: true, label: true } }),
        prisma.customer.findMany({ where: { deletedAt: null, portalUser: null }, orderBy: { code: 'asc' }, select: { code: true, name: true } }),
      ])
    } catch (e) {
      console.error('No se pudieron cargar colaboradores/clientes para el formulario', e)
    }
  }

  const byRole = new Map<string, number>()
  for (const u of users ?? []) byRole.set(u.roleCode, (byRole.get(u.roleCode) ?? 0) + 1)

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <section className="surface-card flex flex-col gap-4 p-6 sm:flex-row sm:items-center">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-navy text-white shadow-sm dark:bg-electric">
          <ShieldCheck className="h-6 w-6" />
        </span>
        <div className="flex-1">
          <h1 className="text-2xl font-bold tracking-tight">Usuarios y Roles</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Cuentas con acceso a CARSYSTEM 360° y lo que cada rol puede hacer.{' '}
            {canManage ? 'Como administrador puede crear usuarios y activarlos o desactivarlos.' : 'Solo el Administrador crea o desactiva usuarios.'}
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 self-start rounded-full bg-turquoise/10 px-3 py-1 text-xs font-semibold text-turquoise sm:self-center">
          <Users className="h-3.5 w-3.5" /> {users.length} usuarios
        </span>
        {canManage && (
          <ActionDialog
            label="Crear usuario"
            title="Crear usuario"
            description="El usuario podrá ingresar de inmediato con el correo y la contraseña inicial que defina aquí."
            endpoint="/api/usuarios"
            submitLabel="Crear usuario"
            fields={[
              { name: 'name', label: 'Nombre completo', required: true, full: true },
              { name: 'email', label: 'Correo', type: 'email', required: true },
              { name: 'password', label: 'Contraseña inicial', type: 'password', required: true, hint: 'Mínimo 8 caracteres.' },
              { name: 'roleCode', label: 'Rol', type: 'select', required: true, options: ROLE_CODES.map((c: RoleCode) => ({ value: c, label: ROLES[c].name })) },
              { name: 'phone', label: 'Teléfono', type: 'tel' },
              {
                name: 'employeeCode',
                label: 'Colaborador vinculado',
                type: 'select',
                placeholder: 'Sin vincular',
                options: employees.map((e) => ({ value: e.code, label: e.label })),
                hint: 'Obligatorio para Asesor comercial.',
              },
              {
                name: 'customerCode',
                label: 'Ficha de cliente (solo rol Cliente)',
                type: 'select',
                placeholder: 'Sin vincular',
                options: freeCustomers.map((c) => ({ value: c.code, label: `${c.code} · ${c.name}` })),
              },
            ]}
          />
        )}
      </section>

      {me.isPlatformAdmin && <Tabs active="usuarios" />}

      <section className="surface-card overflow-hidden">
        <div className="px-6 py-4">
          <h2 className="text-base font-semibold">Usuarios registrados</h2>
        </div>
        {loadError ? (
          <p className="px-6 pb-6 text-sm text-destructive">No fue posible cargar los usuarios.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="bg-muted/60 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-6 py-3 font-semibold">Usuario</th>
                  <th className="px-4 py-3 font-semibold">Rol</th>
                  <th className="px-4 py-3 font-semibold">Vínculo</th>
                  <th className="px-4 py-3 font-semibold">Estado</th>
                  <th className="px-6 py-3 font-semibold">Último ingreso</th>
                  {canManage && <th className="px-4 py-3 font-semibold">Acción</th>}
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id} className="border-t border-border/60 transition-colors hover:bg-muted/40">
                    <td className="px-6 py-3">
                      <div className="flex items-center gap-3">
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-navy/10 text-xs font-bold text-navy dark:bg-blue-400/15 dark:text-blue-300">
                          {initials(u.name ?? u.email)}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-medium">{u.name ?? 'Sin nombre'}</p>
                          <p className="truncate text-xs text-muted-foreground">{u.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-semibold text-secondary-foreground">{roleName(u.roleCode)}</span>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {u.employeeCode ? `Colaborador ${u.employeeCode}` : u.customer?.name ? `Cliente: ${u.customer.name}` : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${u.active ? 'bg-turquoise/10 text-turquoise' : 'bg-destructive/10 text-destructive'}`}
                      >
                        {u.active ? 'Activo' : 'Inactivo'}
                      </span>
                    </td>
                    <td className="px-6 py-3 text-xs text-muted-foreground">{formatDateTime(u.lastLoginAt, 'Nunca')}</td>
                    {canManage && (
                      <td className="px-4 py-3">
                        {u.id === me.id ? (
                          <span className="text-xs text-muted-foreground">Su usuario</span>
                        ) : (
                          <ActionDialog
                            label={u.active ? 'Desactivar' : 'Activar'}
                            title={`${u.active ? 'Desactivar' : 'Activar'} a ${u.name ?? u.email}`}
                            description={
                              u.active
                                ? 'El usuario no podrá ingresar y sus sesiones abiertas dejarán de funcionar. Sus registros se conservan.'
                                : 'El usuario podrá volver a ingresar con su contraseña actual.'
                            }
                            endpoint={`/api/usuarios/${u.id}`}
                            method="PATCH"
                            fields={[]}
                            fixed={{ active: !u.active }}
                            submitLabel={u.active ? 'Desactivar' : 'Activar'}
                            icon="power"
                            variant="outline"
                            size="xs"
                          />
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="roles">
        <h2 id="roles" className="mb-3 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
          <KeyRound className="h-4 w-4" /> Roles definidos
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {ROLE_CODES.map((code: RoleCode) => (
            <div key={code} className="surface-card p-5">
              <p className="text-sm font-semibold">{ROLES[code].name}</p>
              <p className="mt-1 text-xs text-muted-foreground">{ROLES[code].description}</p>
              <p className="mt-3 text-xs">
                <span className="font-semibold text-electric">{permissionsFor(code, access).length}</span> permisos
                {isCustomized(code, own) && <span className="text-amber-600"> (personalizado)</span>} ·{' '}
                <span className="font-semibold">{byRole.get(code) ?? 0}</span> usuarios
              </p>
            </div>
          ))}
        </div>
      </section>

      {canEditRoles && (
        <section aria-labelledby="permisos">
          <h2 id="permisos" className="mb-3 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
            <ShieldCheck className="h-4 w-4" /> Permisos por rol
          </h2>
          <RolePermissionsEditor
            roles={EDITABLE_ROLES.map((code) => ({
              code,
              name: ROLES[code].name,
              description: ROLES[code].description,
              permisos: permissionsFor(code, own),
              predeterminados: defaultPermissionsFor(code),
              personalizado: isCustomized(code, own),
            }))}
            groups={permGroups}
          />
        </section>
      )}
    </div>
  )
}
