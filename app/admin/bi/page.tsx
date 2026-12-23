import { Suspense } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { requireStaff } from '@/lib/authz'
import { can } from '@/lib/rbac'
import { KpiBoard } from '@/components/admin/kpi-board'
import { GoalsTab } from '@/components/admin/goals'
import { currentMonth, isMonth } from '@/lib/meses'
import { biPayload } from '@/lib/bi-data'
import { DashboardSkeleton } from '@/components/admin/skeletons'
import { BiView } from './bi-view'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Inteligencia de negocios' }

const TABS = [
  { id: 'analisis', label: 'Rentabilidad, clientes e inventario' },
  { id: 'metas', label: 'Metas por asesor' },
  { id: 'indicadores', label: 'Indicadores del MVP (9 KPI)' },
] as const

export default async function BiPage({ searchParams }: { searchParams: Promise<{ vista?: string; mes?: string }> }) {
  const user = await requireStaff('bi.view', '/admin/bi')
  const { vista, mes } = await searchParams
  // Las ventas por persona son para quien ve todas las cotizaciones o fija las metas.
  const canTeam = can(user, 'quotes.view_all') || can(user, 'kpi.goals')
  const tabs = TABS.filter((t) => t.id !== 'metas' || canTeam)
  const tab = tabs.find((t) => t.id === vista)?.id ?? 'analisis'

  return (
    <div>
      <nav aria-label="Vistas de Inteligencia de negocios" className="mx-auto flex max-w-6xl flex-wrap gap-2 px-4 pt-6 sm:px-6 lg:px-8">
        {tabs.map((t) => (
          <Link
            key={t.id}
            href={t.id === 'analisis' ? '/admin/bi' : `/admin/bi?vista=${t.id}`}
            aria-current={tab === t.id ? 'page' : undefined}
            className={`rounded-full border px-4 py-1.5 text-sm font-medium transition ${tab === t.id ? 'border-transparent bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {tab === 'metas' ? (
        <div className="mx-auto max-w-6xl space-y-4 px-4 py-6 sm:px-6 lg:px-8">
          <header>
            <h1 className="text-2xl font-bold tracking-tight">Metas por asesor</h1>
            <p className="mt-1 text-sm text-muted-foreground">Meta de ventas del mes frente a lo vendido. Cada asesor ve la suya en su Dashboard.</p>
          </header>
          <GoalsTab month={isMonth(mes) ? mes : currentMonth()} canGoal={can(user, 'kpi.goals')} />
        </div>
      ) : tab === 'indicadores' ? (
        <div className="mx-auto max-w-6xl space-y-4 px-4 py-6 sm:px-6 lg:px-8">
          <header>
            <h1 className="text-2xl font-bold tracking-tight">Indicadores del MVP</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Los nueve indicadores de la guía, cada uno frente a su línea base (expediente histórico) y su meta. El valor actual cuenta solo lo registrado por el MVP.
              {can(user, 'kpi.goals') ? ' Puede ajustar cada meta con el botón «Meta».' : ''}
            </p>
          </header>
          <KpiBoard canGoal={can(user, 'kpi.goals')} />
        </div>
      ) : (
        <Suspense fallback={<DashboardSkeleton />}>
          {/* Las consultas arrancan en el servidor en paralelo con la descarga de los gráficos. */}
          <BiView
            initialData={biPayload().catch((e) => {
              console.error('Error al calcular inteligencia de negocios', e)
              return null
            })}
          />
        </Suspense>
      )}
    </div>
  )
}
