import { Suspense } from 'react'
import type { Metadata } from 'next'
import { requireStaff } from '@/lib/authz'
import { dashboardPayload } from '@/lib/dashboard-data'
import { DashboardSkeleton } from '@/components/admin/skeletons'
import { DashboardView } from './dashboard-view'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Dashboard ejecutivo' }

export default async function DashboardPage() {
  const user = await requireStaff('dashboard.view', '/admin/dashboard')
  // Las consultas arrancan ya, en paralelo con la descarga del JavaScript de los gráficos; si fallan,
  // la vista vuelve a intentarlo desde el navegador con /api/dashboard.
  const initialData = dashboardPayload(user).catch((e) => {
    console.error('Error al calcular el dashboard', e)
    return null
  })
  const firstName = (user.name ?? '').split(' ')?.[0] ?? ''
  return (
    <Suspense
      fallback={
        <div className="min-h-[60vh]">
          <div className="px-4 pb-1 pt-5 sm:px-6 lg:px-8">
            <p className="text-sm text-muted-foreground">
              Hola{firstName ? `, ${firstName}` : ''}. Este es el pulso comercial y operativo de Carsystem.
            </p>
          </div>
          <DashboardSkeleton />
        </div>
      }
    >
      <DashboardView firstName={firstName} initialData={initialData} />
    </Suspense>
  )
}
