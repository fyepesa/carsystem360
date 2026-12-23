import type { Metadata } from 'next'
import Link from 'next/link'
import { KeyRound, ShieldCheck, Users } from 'lucide-react'
import { getAccessContext, requireStaff } from '@/lib/authz'
import type { Prisma } from '@prisma/client'
import { ResetPasswordDialog } from '@/components/admin/usuarios/reset-password-dialog'
import { prisma } from '@/lib/db'
import { ASSIGNABLE_PERMISSIONS, EDITABLE_ROLES, PERMISSIONS, ROLES, ROLE_CODES, defaultPermissionsFor, can, isRoleCode, isCustomized, permissionsFor, roleName, type RoleCode } from '@/lib/rbac'
import { RolePermissionsEditor, type PermGroup } from '@/components/admin/role-permissions-editor'
import { formatDateTime, initials } from '@/lib/format'
import { ActionDialog } from '@/components/admin/action-dialog'
import { EmpresasTab } from '@/components/admin/plataforma/empresas-tab'

const PAGE = 50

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

export default async function UsuariosPage({ searchParams }: { searchParams: Promise<{ vista?: string; filtro?: string; empresa?: string; q?: string; rol?: string; pagina?: string }> }) {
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
    phone: string | null
    employeeCode: string | null
    customer: { code: string; name: string } | null
  }[] = []
  let loadError = false
  let total = 0
  const byRole = new Map<string, number>()
  const q = (sp.q ?? '').trim().slice(0, 80)
  const rol = isRoleCode(sp.rol) ? sp.rol : ''
  const page = Math.min(1000, Math.max(1, Math.trunc(Number(sp.pagina)) || 1))
  const visible: Prisma.UserWhereInput = { deletedAt: null, NOT: { email: { endsWith: '@example.com' } } }
  const text = { contains: q, mode: 'insensitive' as const }
  const where: Prisma.UserWhereInput = { ...visible, ...(rol ? { roleCode: rol } : {}), ...(q ? { OR: [{ name: text }, { email: text }, { employeeCode: text }, { customer: { name: text } }] } : {}) }
  try {
    const [rows, count, roles] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: [{ roleCode: 'asc' }, { email: 'asc' }],
        skip: (page - 1) * PAGE,
        take: PAGE,
        select: { id: true, name: true, email: true, phone: true, roleCode: true, active: true, lastLoginAt: true, employeeCode: true, customer: { select: { code: true, name: true } } },
      }),
      prisma.user.count({ where }),
      prisma.user.groupBy({ by: ['roleCode'], where: visible, _count: { _all: true } }),
    ])
    users = rows
    total = count
    for (const r of roles) byRole.set(r.roleCode, r._count._all)
  } catch (e) {
    console.error('No se pudo cargar la lista de usuarios', e)
    loadError = true
  }
  const pages = Math.max(1, Math.ceil(total / PAGE))
  const pageHref = (n: number) => `/admin/usuarios?${new URLSearchParams({ ...(q ? { q } : {}), ...(rol ? { rol } : {}), pagina: String(n) })}`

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

  // Quien gestiona usuarios sin ser Administrador no puede asignar ese rol (la API también lo exige).
  const roleOptions = ROLE_CODES.filter((c) => c !== 'ADMIN' || me.role === 'ADMIN').map((c) => ({ value: c as string, label: ROLES[c].name }))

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
            {canManage ? 'Como administrador puede crear usuarios, editarlos, restablecer su contraseña y activarlos o desactivarlos.' : 'Solo el Administrador crea, edita o desactiva usuarios.'}
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 self-start rounded-full bg-turquoise/10 px-3 py-1 text-xs font-semibold text-turquoise sm:self-center">
          <Users className="h-3.5 w-3.5" /> {[...byRole.values()].reduce((a, b) => a + b, 0)} usuarios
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
              { name: 'password', label: 'Contraseña inicial', type: 'password', required: true, hint: 'Mínimo 8 caracteres. La persona puede cambiarla desde su perfil.' },
              { name: 'roleCode', label: 'Rol', type: 'select', required: true, options: roleOptions },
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
        <div className="flex flex-col gap-3 px-6 py-4 lg:flex-row lg:items-center lg:justify-between">
          <h2 className="text-base font-semibold">Usuarios registrados ({total})</h2>
          <form method="get" action="/admin/usuarios" role="search" aria-label="Buscar usuarios" className="flex flex-wrap items-center gap-2 text-sm">
            <input name="q" defaultValue={q} placeholder="Nombre, correo o vínculo" aria-label="Nombre, correo o vínculo" className="h-9 w-full rounded-lg border bg-background px-3 sm:w-56" />
            <select name="rol" defaultValue={rol} aria-label="Rol" className="h-9 rounded-lg border bg-background px-2">
              <option value="">Todos los roles</option>
              {ROLE_CODES.map((c) => <option key={c} value={c}>{ROLES[c].name}</option>)}
            </select>
            <button type="submit" className="h-9 rounded-lg bg-primary px-3 font-medium text-primary-foreground hover:opacity-90">Buscar</button>
            {(q || rol) && <Link href="/admin/usuarios" className="font-medium text-electric hover:underline">Quitar filtros</Link>}
          </form>
        </div>
        {loadError ? (
          <p className="px-6 pb-6 text-sm text-destructive">No fue posible cargar los usuarios.</p>
        ) : users.length === 0 ? (
          <p className="px-6 pb-6 text-sm text-muted-foreground">Ningún usuario coincide con la búsqueda.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] text-sm">
              <thead className="bg-muted/60 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-6 py-3 font-semibold">Usuario</th>
                  <th className="px-3 py-3 font-semibold">Rol y vínculo</th>
                  <th className="px-3 py-3 font-semibold">Estado y último ingreso</th>
                  {canManage && <th className="px-3 py-3 font-semibold">Acción</th>}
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
                    <td className="px-3 py-3">
                      <span className="whitespace-nowrap rounded-full bg-secondary px-2.5 py-0.5 text-xs font-semibold text-secondary-foreground">{roleName(u.roleCode)}</span>
                      {(u.employeeCode || u.customer) && (
                        <p className="mt-1 text-xs text-muted-foreground">{u.employeeCode ? `Colaborador ${u.employeeCode}` : `Cliente: ${u.customer?.name}`}</p>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${u.active ? 'bg-turquoise/10 text-turquoise' : 'bg-destructive/10 text-destructive'}`}
                      >
                        {u.active ? 'Activo' : 'Inactivo'}
                      </span>
                      <p className="mt-1 whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(u.lastLoginAt, 'Nunca ha ingresado')}</p>
                    </td>
                    {canManage && (
                      <td className="px-3 py-3">
                        {u.roleCode === 'ADMIN' && me.role !== 'ADMIN' ? (
                          <span className="text-xs text-muted-foreground">Solo un Administrador</span>
                        ) : (
                          <div className="flex items-center gap-1">
                          <ActionDialog
                            label="Editar"
                            title={`Editar a ${u.name ?? u.email}`}
                            description={u.id === me.id ? 'Su propio rol solo lo cambia otro Administrador.' : 'El cambio de rol se aplica desde la siguiente página que abra la persona.'}
                            endpoint={`/api/usuarios/${u.id}`}
                            method="PATCH"
                            sendEmpty
                            submitLabel="Guardar"
                            icon="check"
                            variant="outline"
                            size="xs"
                            fields={[
                              { name: 'name', label: 'Nombre completo', required: true, full: true, defaultValue: u.name ?? '' },
                              { name: 'email', label: 'Correo', type: 'email', required: true, defaultValue: u.email, hint: 'Es también su usuario de ingreso.' },
                              { name: 'phone', label: 'Teléfono', type: 'tel', defaultValue: u.phone ?? '' },
                              ...(u.id === me.id ? [] : [{ name: 'roleCode', label: 'Rol', type: 'select' as const, required: true, defaultValue: u.roleCode, options: roleOptions }]),
                              {
                                name: 'employeeCode', label: 'Colaborador vinculado', type: 'select', placeholder: 'Sin vincular', defaultValue: u.employeeCode ?? '', hint: 'Obligatorio para Asesor comercial.',
                                options: [...(u.employeeCode ? [{ value: u.employeeCode, label: `${u.employeeCode} (actual)` }] : []), ...employees.map((e) => ({ value: e.code, label: e.label }))],
                              },
                              ...(u.id === me.id ? [] : [{ name: 'customerCode', label: 'Código de la ficha de cliente', defaultValue: u.customer?.code ?? '', placeholder: 'Ej. C012', hint: 'Solo para el rol Cliente.' }]),
                            ]}
                          />
                          {u.id === me.id ? (
                            <span className="text-xs text-muted-foreground">Su usuario</span>
                          ) : (
                          <>
                          {u.active && <ResetPasswordDialog userId={u.id} name={u.name ?? u.email} email={u.email} />}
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
                          </>
                          )}
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(pages > 1 || page > 1) && (
          <nav aria-label="Páginas" className="flex items-center justify-between border-t px-6 py-3 text-sm">
            {page > 1 ? <Link href={pageHref(Math.min(page - 1, pages))} className="font-medium text-electric hover:underline">Anterior</Link> : <span />}
            <span className="text-muted-foreground">Página {page} de {pages}</span>
            {page < pages ? <Link href={pageHref(page + 1)} className="font-medium text-electric hover:underline">Siguiente</Link> : <span />}
          </nav>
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
