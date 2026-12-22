import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { reporteTitular } from '@/lib/privacidad'
import { customerInScope } from '@/lib/scope'

export const dynamic = 'force-dynamic'

/** Reporte de los datos del titular vinculado a la solicitud (para revisarlo antes de responder una consulta). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('pqr.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const r = await prisma.habeasRequest.findUnique({ where: { id }, select: { code: true, customerId: true } })
  if (!r) return NextResponse.json({ error: 'La solicitud no existe.' }, { status: 404 })
  if (!r.customerId) return NextResponse.json({ error: 'La solicitud no está vinculada a un cliente.' }, { status: 400 })
  if (!(await customerInScope(g.user, r.customerId))) return NextResponse.json({ error: 'El cliente de esta solicitud no está en su cartera.' }, { status: 403 })
  const texto = await reporteTitular(r.customerId)
  if (!texto) return NextResponse.json({ error: 'Cliente no encontrado.' }, { status: 404 })
  await audit(g.user, 'VER_DATOS_TITULAR', 'HabeasRequest', id, { codigo: r.code })
  return new NextResponse(texto, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
}
