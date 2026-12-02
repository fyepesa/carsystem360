import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, nextCode, serverError, withCodeRetry } from '@/lib/api'
import { ownEmployeeCode } from '@/lib/scope'

export const dynamic = 'force-dynamic'

class ConvertError extends Error {}

/** Convierte una cotización ACEPTADA en pedido, reservando el stock (quotes.convert). El asesor solo sobre las suyas. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('quotes.convert')
  if (!g.ok) return g.response
  const { id } = await params

  try {
    const q = await prisma.quotation.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true, number: true, status: true, advisorCode: true, customerId: true, channel: true,
        subtotal: true, discount: true, tax: true, total: true,
        order: { select: { id: true, number: true } },
        items: { select: { productId: true, description: true, quantity: true, unitPrice: true, discountPct: true, lineTotal: true } },
      },
    })
    if (!q) return badRequest('La cotización no existe.', 404)
    if (g.user.role === 'ASESOR') {
      const code = await ownEmployeeCode(g.user)
      if (!q.advisorCode || q.advisorCode !== code) return badRequest('Solo puede convertir sus propias cotizaciones.', 403)
    }
    if (q.order) return badRequest(`La cotización ya tiene el pedido ${q.order.number}.`, 409)
    if (q.status !== 'ACEPTADA') return badRequest('Solo se pueden convertir cotizaciones en estado Aceptada.', 409)
    if (q.items.length === 0) return badRequest('La cotización no tiene líneas.', 409)

    const result = await prisma.$transaction(async (tx) => {
      // Verificar y reservar stock de cada línea.
      for (const it of q.items) {
        const p = await tx.product.findUnique({ where: { id: it.productId }, select: { id: true, sku: true, stockOnHand: true, stockReserved: true } })
        if (!p) throw new ConvertError('Un producto de la cotización ya no existe.')
        const available = p.stockOnHand - p.stockReserved
        if (available < it.quantity) throw new ConvertError(`Stock disponible insuficiente de ${p.sku}: ${available} disponible(s), se requieren ${it.quantity}.`)
      }
      const orderCodes = await tx.order.findMany({ select: { number: true } })
      const number = nextCode(orderCodes.map((o) => o.number), 'PED-', 4)
      const order = await tx.order.create({
        data: {
          number, date: new Date(), quotationId: q.id, customerId: q.customerId, status: 'CONFIRMADO', channel: q.channel,
          subtotal: q.subtotal, discount: q.discount, tax: q.tax, total: q.total, paymentStatus: 'PENDIENTE', createdById: g.user.id, sourceFile: 'crm',
          items: { create: q.items.map((it) => ({ productId: it.productId, description: it.description, quantity: it.quantity, unitPrice: it.unitPrice, discountPct: it.discountPct, lineTotal: it.lineTotal })) },
          history: { create: { toStatus: 'CONFIRMADO', note: `Generado desde cotización ${q.number}`, userName: g.user.name } },
        },
        select: { id: true, number: true, items: { select: { id: true, productId: true, quantity: true } } },
      })
      for (const it of order.items) {
        const p = await tx.product.update({ where: { id: it.productId }, data: { stockReserved: { increment: it.quantity } }, select: { stockOnHand: true, stockReserved: true, sku: true } })
        await tx.stockReservation.create({ data: { productId: it.productId, orderId: order.id, orderItemId: it.id, quantity: it.quantity, status: 'ACTIVA' } })
        await tx.inventoryMovement.create({ data: { productId: it.productId, type: 'RESERVA', quantity: it.quantity, onHandAfter: p.stockOnHand, reservedAfter: p.stockReserved, reason: `Reserva por pedido ${order.number}`, orderId: order.id, userId: g.user.id, sourceFile: 'crm' } })
      }
      await tx.quotation.update({ where: { id: q.id }, data: { status: 'CONVERTIDA' } })
      await tx.quotationStatusHistory.create({ data: { quotationId: q.id, fromStatus: 'ACEPTADA', toStatus: 'CONVERTIDA', note: `Convertida en pedido ${order.number}`, userId: g.user.id, userName: g.user.name } })
      return order
    })
    await audit(g.user, 'CONVERTIR_COTIZACION', 'Order', result.id, { pedido: result.number, cotizacion: q.number })
    return NextResponse.json({ message: `Pedido ${result.number} generado desde la cotización ${q.number}.` }, { status: 201 })
  } catch (e) {
    if (e instanceof ConvertError) return badRequest(e.message, 409)
    return serverError('Error convirtiendo cotización', e)
  }
}
