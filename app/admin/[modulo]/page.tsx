import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { CheckCircle2, Construction, Database, LayoutDashboard, Lock } from 'lucide-react'
import { requireStaff } from '@/lib/authz'
import { NAV_SECTIONS, PERMISSIONS, PERMISSION_CODES, hasPermission, type PermissionCode } from '@/lib/rbac'
import { navIcon } from '@/components/admin/nav-icons'
import { moduleStats, type Tone } from './stats'

export const dynamic = 'force-dynamic'

const TONES: Record<Tone, string> = {
  navy: 'bg-navy/10 text-navy dark:bg-blue-400/10 dark:text-blue-300',
  electric: 'bg-electric/10 text-electric dark:text-blue-300',
  turquoise: 'bg-turquoise/10 text-turquoise dark:text-teal-300',
  orange: 'bg-orange/10 text-orange-dark dark:text-orange-light',
  red: 'bg-destructive/10 text-destructive',
}

function findSection(modulo: string) {
  return NAV_SECTIONS.find((s) => s.href === `/admin/${modulo}`)
}

export async function generateMetadata({ params }: { params: Promise<{ modulo: string }> }): Promise<Metadata> {
  const { modulo } = await params
  return { title: findSection(modulo)?.label ?? 'Módulo' }
}

export default async function ModulePage({ params }: { params: Promise<{ modulo: string }> }) {
  const { modulo } = await params
  const section = findSection(modulo)
  if (!section) notFound()
  const user = await requireStaff(section.permission, section.href)

  let stats: Awaited<ReturnType<typeof moduleStats>> = []
  let statsError = false
  try {
    stats = await moduleStats(section.key, user)
  } catch (e) {
    console.error(`No se pudieron calcular los conteos de ${section.key}`, e)
    statsError = true
  }

  const capabilities = PERMISSION_CODES.filter(
    (p: PermissionCode) => PERMISSIONS[p].module.toLowerCase() === section.label.toLowerCase(),
  )
  const Icon = navIcon(section.icon)

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <section className="surface-card flex flex-col gap-4 p-6 sm:flex-row sm:items-center">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-navy text-white shadow-sm dark:bg-electric">
          <Icon className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold tracking-tight">{section.label}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Estructura de navegación lista. Las pantallas operativas de este módulo se construirán en las siguientes fases.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 self-start rounded-full bg-orange/10 px-3 py-1 text-xs font-semibold text-orange-dark dark:text-orange-light sm:self-center">
          <Construction className="h-3.5 w-3.5" /> En construcción
        </span>
      </section>

      <section aria-labelledby="datos">
        <h2 id="datos" className="mb-3 flex items-center gap-2 text-sm font-semibold text-muted-foreground">
          <Database className="h-4 w-4" /> Datos reales ya cargados
        </h2>
        {statsError ? (
          <p className="surface-card p-5 text-sm text-destructive">No fue posible consultar los conteos de este módulo.</p>
        ) : stats.length === 0 ? (
          <p className="surface-card p-5 text-sm text-muted-foreground">Aún no hay datos para este módulo.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {stats.map((s) => (
              <div key={s.label} className="surface-card p-5">
                <span className={`inline-flex rounded-md px-2 py-0.5 text-[11px] font-semibold ${TONES[s.tone]}`}>{s.label}</span>
                <p className="mt-3 text-2xl font-bold tracking-tight">{s.value}</p>
                {s.hint && <p className="mt-1 text-xs text-muted-foreground">{s.hint}</p>}
              </div>
            ))}
          </div>
        )}
      </section>

      {capabilities.length > 0 && (
        <section className="surface-card p-6" aria-labelledby="capacidades">
          <h2 id="capacidades" className="text-base font-semibold">Capacidades previstas y permisos de su rol</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Según la matriz de roles, estas son las acciones del módulo y si su rol podrá ejecutarlas.
          </p>
          <ul className="mt-4 grid gap-2 sm:grid-cols-2">
            {capabilities.map((p) => {
              const allowed = hasPermission(user.role, p)
              return (
                <li key={p} className="flex items-start gap-2.5 rounded-lg bg-muted/50 px-3 py-2.5 text-sm">
                  {allowed ? (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-turquoise" aria-label="Permitido" />
                  ) : (
                    <Lock className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-label="No permitido" />
                  )}
                  <span className={allowed ? 'text-foreground' : 'text-muted-foreground'}>{PERMISSIONS[p].description}</span>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <div className="flex justify-end">
        <Link
          href="/admin/dashboard"
          className="inline-flex h-10 items-center gap-2 rounded-lg bg-navy px-4 text-sm font-medium text-white shadow-sm transition hover:bg-navy-800 hover:shadow-md dark:bg-electric"
        >
          <LayoutDashboard className="h-4 w-4" /> Ver dashboard
        </Link>
      </div>
    </div>
  )
}
