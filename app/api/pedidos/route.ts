import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, nextCode, optText, parseBody, serverError, withCodeRetry } from '@/lib/api'
import { computeLines, itemsSchema } from '@/lib/pricing'
import { hasPermission } from '@/lib/rbac'
import { minMarginPct } from '@/lib/settings'
import { customerInScope } from '@/lib/scope'

export const dynamic = 'force-dynamic'

class StockError extends Error {}

const schema = z.object({
  customerId: optText(40),
  channel: optText(40),
  notes: optText(400),
  items: itemsSchema,
})

/** Crea un pedido directo (venta de mostrador) y reserva el stock (orders.manage). */
export async function POST(req: Request) {
  const g = await apiGuard('orders.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    if (d.customerId) {
      const c = await customerInScope(g.user, d.customerId)
      if (!c) return badRequest('El cliente no existe o no está en su cartera.')
    }
    const pricing = { mode: 'sale' as const, withTax: true, allowDiscount: hasPermission(g.user.role, 'quotes.approve_discount'), minMarginPct: await minMarginPct() }
    const result = await withCodeRetry(() =>
      prisma.$transaction(async (tx) => {
        const computed = await computeLines(tx, d.items, pricing)
        if ('error' in computed) throw new StockError(computed.error)
        for (const l of computed.lines) {
          const available = l.stockOnHand - l.stockReserved
          if (available < l.quantity) throw new StockError(`Stock disponible insuficiente de ${l.sku}: ${available} disponible(s), se requieren ${l.quantity}.`)
        }
        const codes = await tx.order.findMany({ select: { number: true } })
        const number = nextCode(codes.map((o) => o.number), 'PED-', 4)
        const order = await tx.order.create({
          data: {
            number, date: new Date(), customerId: d.customerId ?? null, status: 'CONFIRMADO', channel: d.channel ?? 'Mostrador', isDirectSale: true,
            subtotal: computed.subtotal, discount: computed.discount, tax: computed.tax, total: computed.total, paymentStatus: 'PENDIENTE', notes: d.notes ?? null, createdById: g.user.id, sourceFile: 'crm',
            items: { create: computed.lines.map((l) => ({ productId: l.productId, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, discountPct: l.discountPct, lineTotal: l.lineTotal })) },
            history: { create: { toStatus: 'CONFIRMADO', note: 'Pedido directo creado', userName: g.user.name } },
          },
          select: { id: true, number: true, items: { select: { id: true, productId: true, quantity: true } } },
        })
        for (const it of order.items) {
          const p = await tx.product.update({ where: { id: it.productId }, data: { stockReserved: { increment: it.quantity } }, select: { stockOnHand: true, stockReserved: true } })
          await tx.stockReservation.create({ data: { productId: it.productId, orderId: order.id, orderItemId: it.id, quantity: it.quantity, status: 'ACTIVA' } })
          await tx.inventoryMovement.create({ data: { productId: it.productId, type: 'RESERVA', quantity: it.quantity, onHandAfter: p.stockOnHand, reservedAfter: p.stockReserved, reason: `Reserva por pedido ${order.number}`, orderId: order.id, userId: g.user.id, sourceFile: 'crm' } })
        }
        return order
      }),
    )
    await audit(g.user, 'CREAR_PEDIDO', 'Order', result.id, { numero: result.number, items: d.items.length })
    return NextResponse.json({ message: `Pedido ${result.number} creado y stock reservado.` }, { status: 201 })
  } catch (e) {
    if (e instanceof StockError) return badRequest(e.message, 409)
    return serverError('Error creando pedido', e)
  }
}
