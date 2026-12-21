import { Suspense } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { requireStaff } from '@/lib/authz'
import { hasPermission, can } from '@/lib/rbac'
import { KpiBoard } from '@/components/admin/kpi-board'
import { biPayload } from '@/lib/bi-data'
import { DashboardSkeleton } from '@/components/admin/skeletons'
import { BiView } from './bi-view'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Inteligencia de negocios' }

const TABS = [
  { id: 'analisis', label: 'Rentabilidad, clientes e inventario' },
  { id: 'indicadores', label: 'Indicadores del MVP (9 KPI)' },
] as const

export default async function BiPage({ searchParams }: { searchParams: Promise<{ vista?: string }> }) {
  const user = await requireStaff('bi.view', '/admin/bi')
  const { vista } = await searchParams
  const tab = vista === 'indicadores' ? 'indicadores' : 'analisis'

  return (
    <div>
      <nav aria-label="Vistas de Inteligencia de negocios" className="mx-auto flex max-w-6xl flex-wrap gap-2 px-4 pt-6 sm:px-6 lg:px-8">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={t.id === 'analisis' ? '/admin/bi' : '/admin/bi?vista=indicadores'}
            aria-current={tab === t.id ? 'page' : undefined}
            className={`rounded-full border px-4 py-1.5 text-sm font-medium transition ${tab === t.id ? 'border-transparent bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {tab === 'indicadores' ? (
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
