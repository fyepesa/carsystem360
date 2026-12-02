import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, serverError } from '@/lib/api'
import { PAYMENT_METHODS } from '@/lib/catalogs'

export const dynamic = 'force-dynamic'

const schema = z.object({
  amount: z.coerce.number({ error: 'El monto debe ser un número.' }).positive({ message: 'El monto debe ser mayor que cero.' }).max(1_000_000_000),
  method: z.enum(PAYMENT_METHODS, { error: 'Seleccione el medio de pago.' }),
  reference: optText(80),
})

const round = (n: number) => Math.round(n * 100) / 100

/** Registra un pago sobre un pedido y actualiza el estado de pago (payments.register). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('payments.register')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const o = await prisma.order.findUnique({ where: { id }, select: { id: true, number: true, total: true, paidAmount: true, status: true, isHistorical: true } })
    if (!o) return badRequest('El pedido no existe.', 404)
    if (o.isHistorical) return badRequest('Los pedidos históricos ya están liquidados.', 409)
    if (o.status === 'CANCELADO') return badRequest('No se pueden registrar pagos de un pedido cancelado.', 409)
    const total = Number(o.total)
    const prevPaid = Number(o.paidAmount)
    const newPaid = round(prevPaid + d.amount)
    if (newPaid > total + 0.5) return badRequest(`El pago excede el saldo pendiente (${round(total - prevPaid)}).`, 409)
    const paymentStatus = newPaid >= total - 0.5 ? 'PAGADO' : newPaid > 0 ? 'PARCIAL' : 'PENDIENTE'

    await prisma.$transaction([
      prisma.payment.create({ data: { orderId: id, amount: d.amount, method: d.method, reference: d.reference ?? null, userName: g.user.name } }),
      prisma.order.update({ where: { id }, data: { paidAmount: newPaid, paymentStatus } }),
    ])
    await audit(g.user, 'REGISTRAR_PAGO', 'Order', id, { numero: o.number, monto: d.amount, medio: d.method, pagadoTotal: newPaid, estadoPago: paymentStatus })
    return NextResponse.json({ message: `Pago de ${d.amount} registrado en ${o.number}. Estado: ${paymentStatus}.` }, { status: 201 })
  } catch (e) {
    return serverError('Error registrando pago', e)
  }
}
