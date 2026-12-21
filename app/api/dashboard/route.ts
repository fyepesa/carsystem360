import { NextResponse } from 'next/server'
import { apiGuard } from '@/lib/authz'
import { dashboardPayload } from '@/lib/dashboard-data'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await apiGuard('dashboard.view')
  if (!g.ok) return g.response
  try {
    return NextResponse.json(await dashboardPayload(g.user))
  } catch (e) {
    console.error('Error al calcular el dashboard', e)
    return NextResponse.json({ error: 'No se pudieron calcular los indicadores.' }, { status: 500 })
  }
}
