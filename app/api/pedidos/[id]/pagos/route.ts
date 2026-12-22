import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, serverError } from '@/lib/api'
import { PAYMENT_METHODS } from '@/lib/catalogs'
import { orderInScope } from '@/lib/scope'
import { FlowError, registerPayment, toMoney } from '@/lib/stock'

export const dynamic = 'force-dynamic'

const schema = z.object({
  amount: z.coerce.number({ error: 'El monto debe ser un número.' }).positive({ message: 'El monto debe ser mayor que cero.' }).max(1_000_000_000),
  method: z.enum(PAYMENT_METHODS, { error: 'Seleccione el medio de pago.' }),
  reference: optText(80),
})

/** Registra un pago sobre un pedido y actualiza el saldo y el estado de pago en la misma transacción (payments.register). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('payments.register')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    if (!(await orderInScope(g.user, id))) return badRequest('El pedido no existe o no está a su cargo.', 404)
    const amount = toMoney(d.amount)
    if (amount.lte(0)) return badRequest('El monto debe ser mayor que cero.')
    const r = await prisma.$transaction((tx) => registerPayment(tx, id, { amount, method: d.method, reference: d.reference }, g.user))
    await audit(g.user, 'REGISTRAR_PAGO', 'Order', id, { numero: r.number, monto: amount.toNumber(), medio: d.method, pagadoTotal: r.paid.toNumber(), estadoPago: r.paymentStatus })
    return NextResponse.json({ message: `Pago de ${amount.toFixed(2)} registrado en ${r.number}. Estado: ${r.paymentStatus}.` }, { status: 201 })
  } catch (e) {
    if (e instanceof FlowError) return badRequest(e.message, e.status)
    return serverError('Error registrando pago', e)
  }
}
