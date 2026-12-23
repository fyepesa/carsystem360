import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, serverError, withCodeRetry } from '@/lib/api'
import { nextSerial } from '@/lib/consecutivos'
import { computeLines, itemsSchema } from '@/lib/pricing'
import { hasPermission, can } from '@/lib/rbac'
import { minMarginPct } from '@/lib/settings'
import { customerInScope } from '@/lib/scope'
import { FlowError, reserveOrderItems, resolveWarehouse } from '@/lib/stock'
import { notifyNewOrder } from '@/lib/avisos-internos'
import { alertReorder } from '@/lib/reorden'
import { CreditWarning, checkCredit, creditResponseBody } from '@/lib/credito'

export const dynamic = 'force-dynamic'

class StockError extends Error {}

const schema = z.object({
  customerId: optText(40),
  channel: optText(40),
  notes: optText(400),
  // Bodega que reserva y despacha (vacío = bodega principal).
  warehouseId: optText(40),
  items: itemsSchema,
  confirmarCredito: z.boolean().optional(),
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
    const pricing = { mode: 'sale' as const, withTax: true, allowDiscount: can(g.user, 'quotes.approve_discount'), minMarginPct: await minMarginPct() }
    const result = await withCodeRetry(() =>
      prisma.$transaction(async (tx) => {
        const computed = await computeLines(tx, d.items, pricing)
        if ('error' in computed) throw new StockError(computed.error)
        for (const l of computed.lines) {
          const available = l.stockOnHand - l.stockReserved
          if (available < l.quantity) throw new StockError(`Stock disponible insuficiente de ${l.sku}: ${available} disponible(s), se requieren ${l.quantity}.`)
        }
        // Cupo y cartera vencida del cliente: aviso que quien vende debe confirmar (409 → «Confirmar y continuar»).
        const credit = await checkCredit(tx, d.customerId, computed.total, d.confirmarCredito === true)
        const wh = await resolveWarehouse(tx, d.warehouseId)
        const number = await nextSerial(tx, 'pedido')
        const order = await tx.order.create({
          data: {
            number, date: new Date(), customerId: d.customerId ?? null, status: 'CONFIRMADO', channel: d.channel ?? 'Mostrador', isDirectSale: true,
            subtotal: computed.subtotal, discount: computed.discount, tax: computed.tax, total: computed.total, paymentStatus: 'PENDIENTE', notes: d.notes ?? null, createdById: g.user.id, sourceFile: 'crm', warehouseId: wh.id,
            items: { create: computed.lines.map((l) => ({ productId: l.productId, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, discountPct: l.discountPct, lineTotal: l.lineTotal, unitCost: l.unitCost })) },
            history: { create: { toStatus: 'CONFIRMADO', note: 'Pedido directo creado', userName: g.user.name } },
          },
          select: { id: true, number: true, items: { select: { id: true, productId: true, quantity: true } } },
        })
        // Reserva atómica: si otro usuario tomó las unidades entre la validación y este punto, se revierte todo.
        await reserveOrderItems(tx, order, g.user, wh.id)
        return { ...order, credit, warehouse: wh.name }
      }),
    )
    await audit(g.user, 'CREAR_PEDIDO', 'Order', result.id, { numero: result.number, items: d.items.length })
    if (result.credit?.warning) await audit(g.user, 'VENTA_CON_RIESGO_CREDITO', 'Order', result.id, { numero: result.number, saldo: result.credit.balance, cupo: result.credit.limit, vencido: result.credit.overdueAmount })
    await alertReorder(result.items.map((i) => i.productId))
    await notifyNewOrder({ number: result.number, units: result.items.reduce((s, i) => s + i.quantity, 0) }, g.user.id)
    return NextResponse.json({ message: `Pedido ${result.number} creado y stock reservado en ${result.warehouse}.` }, { status: 201 })
  } catch (e) {
    if (e instanceof CreditWarning) return NextResponse.json(creditResponseBody(e), { status: 409 })
    if (e instanceof StockError || e instanceof FlowError) return badRequest(e.message, 409)
    return serverError('Error creando pedido', e)
  }
}
