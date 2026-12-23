import { Suspense } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { Download } from 'lucide-react'
import { requireStaff } from '@/lib/authz'
import { dashboardPayload, dashboardScope } from '@/lib/dashboard-data'
import { APPROVALS_HREF, canApproveAny, countApprovals } from '@/lib/aprobaciones'
import { buildMyDay } from '@/lib/mi-dia'
import { can } from '@/lib/rbac'
import { ApprovalsTab } from '@/components/admin/approvals-tab'
import { MyGoal } from '@/components/admin/goals'
import { PrintButton } from '@/components/admin/print-button'
import { DashboardSkeleton } from '@/components/admin/skeletons'
import { MyDay } from '@/components/admin/my-day'
import { DashboardView } from './dashboard-view'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Dashboard' }

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ vista?: string }> }) {
  const user = await requireStaff('dashboard.view', '/admin/dashboard')
  const { vista } = await searchParams
  const approver = canApproveAny(user)
  const tab = approver && vista === 'aprobaciones' ? 'aprobaciones' : 'dia'
  const pending = approver ? await countApprovals(user).catch(() => 0) : 0
  const tabs = approver && (
    <nav aria-label="Vistas del Dashboard" className="flex flex-wrap gap-2 px-4 pt-5 sm:px-6 lg:px-8 print:hidden">
      {[{ id: 'dia', label: 'Mi día e indicadores', href: '/admin/dashboard' }, { id: 'aprobaciones', label: `Aprobaciones (${pending})`, href: APPROVALS_HREF }].map((t) => (
        <Link key={t.id} href={t.href} aria-current={tab === t.id ? 'page' : undefined} className={`rounded-full border px-4 py-1.5 text-sm font-medium transition ${tab === t.id ? 'border-transparent bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}>{t.label}</Link>
      ))}
    </nav>
  )
  if (tab === 'aprobaciones') {
    return (
      <div className="min-h-[60vh] pb-6">
        {tabs}
        <div className="space-y-4 px-4 pt-5 sm:px-6 lg:px-8">
          <header><h1 className="text-2xl font-bold tracking-tight">Aprobaciones</h1><p className="mt-1 text-sm text-muted-foreground">Lo que espera su decisión, con los datos para tomarla. Cada decisión queda en la auditoría.</p></header>
          <ApprovalsTab user={user} />
        </div>
      </div>
    )
  }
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
      {tabs}
      <p className="print:hidden px-4 pt-5 text-sm text-muted-foreground sm:px-6 lg:px-8">Hola{firstName ? `, ${firstName}` : ''}. Esto es lo que tiene pendiente hoy.</p>
      <Suspense fallback={<p className="px-4 pt-4 text-sm text-muted-foreground sm:px-6 lg:px-8">Revisando sus pendientes…</p>}>
        <div className="print:hidden"><MyDay tasks={tasks} /></div>
      </Suspense>
      {user.role === 'ASESOR' && <Suspense fallback={null}><MyGoal code={user.employeeCode} /></Suspense>}
      {initialData && (
        <Suspense fallback={<DashboardSkeleton />}>
          <div className="mt-6">
            {can(user, 'dashboard.export') && (
              <div className="flex flex-wrap justify-end gap-2 px-4 pb-3 sm:px-6 lg:px-8 print:hidden">
                <a href="/api/dashboard/exportar" download className="inline-flex h-9 items-center gap-2 rounded-md border bg-background px-3 text-sm font-medium hover:bg-muted"><Download className="h-4 w-4" /> Descargar CSV</a>
                <PrintButton label="Imprimir o PDF" variant="outline" />
              </div>
            )}
            <DashboardView initialData={initialData} />
          </div>
        </Suspense>
      )}
    </div>
  )
}
