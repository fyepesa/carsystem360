import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, serverError } from '@/lib/api'
import { ownEmployeeCode } from '@/lib/scope'
import { QuoteFlowError, convertQuotation } from '@/lib/quote-close'

export const dynamic = 'force-dynamic'

/** Convierte una cotización ACEPTADA en pedido, reservando el stock (quotes.convert). El asesor solo sobre las suyas. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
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

    const result = await prisma.$transaction((tx) => convertQuotation(tx, q.id, g.user, 'ACEPTADA'))
    await audit(g.user, 'CONVERTIR_COTIZACION', 'Order', result.id, { pedido: result.number, cotizacion: q.number })
    return NextResponse.json({ message: `Pedido ${result.number} generado desde la cotización ${q.number}.` }, { status: 201 })
  } catch (e) {
    if (e instanceof QuoteFlowError) return badRequest(e.message, 409)
    return serverError('Error convirtiendo cotización', e)
  }
}
