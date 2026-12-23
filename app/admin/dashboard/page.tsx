import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireStaff } from '@/lib/authz'
import { dashboardPayload, dashboardScope } from '@/lib/dashboard-data'
import { buildMyDay } from '@/lib/mi-dia'
import { DashboardSkeleton } from '@/components/admin/skeletons'
import { MyDay } from '@/components/admin/my-day'
import { DashboardView } from './dashboard-view'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Dashboard' }

export default async function DashboardPage() {
  const user = await requireStaff('dashboard.view', '/admin/dashboard')
  const see = dashboardScope(user)
  const charts = see.commercial || see.inventory
  // Las consultas arrancan ya, en paralelo con la descarga del JavaScript de los gráficos; si fallan,
  // la vista vuelve a intentarlo desde el navegador con /api/dashboard.
  const tasks = buildMyDay(user)
  const initialData = charts
    ? dashboardPayload(user).catch((e) => {
        console.error('Error al calcular el dashboard', e)
        return null
      })
    : null
  const firstName = (user.name ?? '').split(' ')?.[0] ?? ''
  return (
    <div className="min-h-[60vh] pb-6">
      <p className="px-4 pt-5 text-sm text-muted-foreground sm:px-6 lg:px-8">Hola{firstName ? `, ${firstName}` : ''}. Esto es lo que tiene pendiente hoy.</p>
      <Suspense fallback={<p className="px-4 pt-4 text-sm text-muted-foreground sm:px-6 lg:px-8">Revisando sus pendientes…</p>}>
        <MyDay tasks={tasks} />
      </Suspense>
      {initialData && (
        <Suspense fallback={<DashboardSkeleton />}>
          <div className="mt-6">
            <DashboardView initialData={initialData} />
          </div>
        </Suspense>
      )}
    </div>
  )
}
