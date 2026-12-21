import { NextResponse } from 'next/server'
import { apiGuard } from '@/lib/authz'
import { biPayload } from '@/lib/bi-data'

export const dynamic = 'force-dynamic'

export async function GET() {
  const g = await apiGuard('bi.view')
  if (!g.ok) return g.response
  try {
    return NextResponse.json(await biPayload())
  } catch (e) {
    console.error('Error al calcular inteligencia de negocios', e)
    return NextResponse.json({ error: 'No se pudieron calcular los indicadores.' }, { status: 500 })
  }
}
