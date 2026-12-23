import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, readJson, serverError } from '@/lib/api'
import { ownEmployeeCode } from '@/lib/scope'
import { QuoteFlowError, convertQuotation } from '@/lib/quote-close'
import { notifyNewOrder } from '@/lib/avisos-internos'
import { alertReorder } from '@/lib/reorden'
import { CreditWarning, creditResponseBody } from '@/lib/credito'

export const dynamic = 'force-dynamic'

/** Convierte una cotización ACEPTADA en pedido, reservando el stock (quotes.convert). El asesor solo sobre las suyas. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('quotes.convert')
  if (!g.ok) return g.response
  const { id } = await params

  try {
    const q = await prisma.quotation.findFirst({ where: { id, deletedAt: null }, select: { id: true, number: true, status: true, advisorCode: true } })
    if (!q) return badRequest('La cotización no existe.', 404)
    if (g.user.role === 'ASESOR') {
      const code = await ownEmployeeCode(g.user)
      if (!q.advisorCode || q.advisorCode !== code) return badRequest('Solo puede convertir sus propias cotizaciones.', 403)
    }
    if (q.status !== 'ACEPTADA') return badRequest('Solo se pueden convertir cotizaciones en estado Aceptada.', 409)

    const raw = (await readJson(req)) as { confirmarCredito?: unknown; warehouseId?: unknown } | null
    const warehouseId = typeof raw?.warehouseId === 'string' && raw.warehouseId.trim() ? raw.warehouseId.trim() : null
    const result = await prisma.$transaction((tx) => convertQuotation(tx, q.id, g.user, 'ACEPTADA', { confirmarCredito: raw?.confirmarCredito === true, warehouseId }))
    await audit(g.user, 'CONVERTIR_COTIZACION', 'Order', result.id, { pedido: result.number, cotizacion: q.number })
    if (result.credit?.warning) await audit(g.user, 'VENTA_CON_RIESGO_CREDITO', 'Order', result.id, { numero: result.number, saldo: result.credit.balance, cupo: result.credit.limit, vencido: result.credit.overdueAmount })
    await alertReorder(result.productIds)
    await notifyNewOrder(result, g.user.id)
    return NextResponse.json({ message: `Pedido ${result.number} generado desde la cotización ${q.number}.` }, { status: 201 })
  } catch (e) {
    if (e instanceof CreditWarning) return NextResponse.json(creditResponseBody(e), { status: 409 })
    if (e instanceof QuoteFlowError) return badRequest(e.message, 409)
    return serverError('Error convirtiendo cotización', e)
  }
}
