import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, serverError } from '@/lib/api'
import { hasPermission, can } from '@/lib/rbac'
import { ownEmployeeCode } from '@/lib/scope'
import { LOSS_REASONS } from '@/lib/catalogs'
import { QuoteFlowError, convertQuotation } from '@/lib/quote-close'
import { notifyNewOrder } from '@/lib/avisos-internos'
import { alertReorder } from '@/lib/reorden'
import { CreditWarning, creditResponseBody } from '@/lib/credito'

export const dynamic = 'force-dynamic'

const schema = z.discriminatedUnion('resultado', [
  z.object({ resultado: z.literal('GANADA'), nota: optText(300), confirmarCredito: z.boolean().optional() }),
  z.object({
    resultado: z.literal('PERDIDA'),
    motivo: z.enum(LOSS_REASONS, { error: 'Seleccione el motivo de pérdida: es obligatorio para cerrar.' }),
    nota: optText(300),
  }),
], { error: 'Seleccione si la cotización se ganó o se perdió.' })

const CLOSED = new Set(['CONVERTIDA', 'RECHAZADA', 'VENCIDA'])

/**
 * Cierre de una cotización (quotes.edit).
 * - GANADA: pasa a Aceptada y genera el pedido reservando el stock, en una sola transacción (las existencias disponibles bajan).
 * - PERDIDA: exige motivo de la lista; queda Rechazada con motivo y nota.
 * El asesor solo cierra las suyas o las automáticas sin asesor (que quedan asignadas a él).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('quotes.edit')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const q = await prisma.quotation.findFirst({ where: { id, deletedAt: null }, select: { id: true, number: true, status: true, advisorCode: true } })
    if (!q) return badRequest('La cotización no existe.', 404)
    if (CLOSED.has(q.status)) return badRequest(`La cotización ya está cerrada (${q.status}).`, 409)
    const myCode = await ownEmployeeCode(g.user)
    if (g.user.role === 'ASESOR' && q.advisorCode && q.advisorCode !== myCode) return badRequest('Solo puede cerrar sus propias cotizaciones.', 403)
    const assign = !q.advisorCode && myCode ? { advisorCode: myCode } : {}

    if (d.resultado === 'PERDIDA') {
      await prisma.$transaction([
        prisma.quotation.update({ where: { id }, data: { status: 'RECHAZADA', lossReason: d.motivo, lossNotes: d.nota ?? null, ...assign } }),
        prisma.quotationStatusHistory.create({ data: { quotationId: id, fromStatus: q.status as never, toStatus: 'RECHAZADA', note: `Perdida: ${d.motivo}${d.nota ? ` · ${d.nota}` : ''}`, userId: g.user.id, userName: g.user.name } }),
      ])
      await audit(g.user, 'CERRAR_COTIZACION_PERDIDA', 'Quotation', id, { numero: q.number, motivo: d.motivo })
      return NextResponse.json({ message: `Cotización ${q.number} cerrada como perdida (${d.motivo}).` })
    }

    if (!can(g.user, 'quotes.convert')) return badRequest('No tiene permiso para cerrar ventas (convertir en pedido).', 403)
    const order = await prisma.$transaction(async (tx) => {
      // Solo si sigue abierta: dos cierres simultáneos no generan dos pedidos.
      const open = await tx.quotation.updateMany({ where: { id, status: { notIn: [...CLOSED] as never } }, data: { status: 'ACEPTADA', ...assign } })
      if (open.count === 0) throw new QuoteFlowError('La cotización ya fue cerrada por otro usuario. Actualice la página.')
      await tx.quotationStatusHistory.create({ data: { quotationId: id, fromStatus: q.status as never, toStatus: 'ACEPTADA', note: `Ganada${d.nota ? `: ${d.nota}` : ''}`, userId: g.user.id, userName: g.user.name } })
      return convertQuotation(tx, id, g.user, 'ACEPTADA', { confirmarCredito: d.confirmarCredito === true })
    })
    await audit(g.user, 'CERRAR_COTIZACION_GANADA', 'Order', order.id, { cotizacion: q.number, pedido: order.number })
    if (order.credit?.warning) await audit(g.user, 'VENTA_CON_RIESGO_CREDITO', 'Order', order.id, { numero: order.number, saldo: order.credit.balance, cupo: order.credit.limit, vencido: order.credit.overdueAmount })
    await alertReorder(order.productIds)
    await notifyNewOrder(order, g.user.id)
    return NextResponse.json({ message: `Venta cerrada: pedido ${order.number} generado y stock reservado.` }, { status: 201 })
  } catch (e) {
    if (e instanceof CreditWarning) return NextResponse.json(creditResponseBody(e), { status: 409 })
    if (e instanceof QuoteFlowError) return badRequest(e.message, 409)
    return serverError('Error cerrando cotización', e)
  }
}
