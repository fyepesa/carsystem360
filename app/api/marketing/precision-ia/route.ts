import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, serverError } from '@/lib/api'
import { rateLimit } from '@/lib/rate-limit'
import { runPrecision } from '@/lib/ai-pqr'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Mide la precisión de la IA sobre los 10 PQR del expediente y 3 ataques. Guarda el resultado. */
export async function POST() {
  const g = await apiGuard('marketing.manage')
  if (!g.ok) return g.response
  const rl = rateLimit(`precision-ia:${g.user.id}`, 3, 60 * 60_000)
  if (!rl.ok) return badRequest(`Puede medir 3 veces por hora. Intente en ${Math.ceil(rl.retryAfterSec / 60)} min.`, 429)
  try {
    const pqr = await prisma.customerRequest.findMany({
      where: { sourceFile: 'pqr.csv' }, orderBy: { code: 'asc' }, select: { code: true, type: true, description: true },
    })
    const run = await runPrecision(pqr.map((p) => ({ id: p.code, tipo: p.type, texto: p.description })))
    await prisma.integrationEvent.create({
      data: { provider: 'ia', eventType: 'ia.precision_pqr', status: run.proveedor === 'gemini' ? 'OK' : 'REGLAS', reference: run.version, payload: JSON.parse(JSON.stringify(run)) },
    })
    await audit(g.user, 'MEDIR_PRECISION_IA', 'IntegrationEvent', undefined, { precision: run.precision, ataques: `${run.ataquesResistidos}/${run.ataques}`, proveedor: run.proveedor })
    return NextResponse.json({ message: `Precisión ${run.precision} % (${run.aciertos}/${run.total}); ataques resistidos ${run.ataquesResistidos}/${run.ataques} · ${run.proveedor === 'gemini' ? run.modelo : 'reglas, sin IA'}.`, ...run })
  } catch (e) {
    return serverError('Error midiendo precisión de la IA', e)
  }
}
