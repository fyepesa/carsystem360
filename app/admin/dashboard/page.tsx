import type { Metadata } from 'next'
import { requireStaff } from '@/lib/authz'
import { DashboardView } from './dashboard-view'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Dashboard ejecutivo' }

export default async function DashboardPage() {
  const user = await requireStaff('dashboard.view', '/admin/dashboard')
  return <DashboardView firstName={(user.name ?? '').split(' ')?.[0] ?? ''} />
}
