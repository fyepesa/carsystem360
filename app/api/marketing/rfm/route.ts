import { NextResponse } from 'next/server'
import { apiGuard } from '@/lib/authz'
import { serverError } from '@/lib/api'
import { loadRfm } from '@/lib/marketing'

export const dynamic = 'force-dynamic'

/** Cartera RFM: solo gerencia (marketing.rfm). */
export async function GET() {
  const g = await apiGuard('marketing.rfm')
  if (!g.ok) return g.response
  try {
    return NextResponse.json({ clientes: await loadRfm() })
  } catch (e) {
    return serverError('Error calculando RFM', e)
  }
}
