// Control de crédito con datos: cartera abierta del cliente y verificación al vender.
import type { Prisma, PrismaClient } from '@prisma/client'
import { creditMessage, evaluateCredit, type CreditStatus, type OpenOrder } from '@/lib/credito-rules'

type Db = Prisma.TransactionClient | PrismaClient

/** Pedidos con saldo que cuentan para la cartera (no históricos, no cancelados ni devueltos, no pagados). */
export const OPEN_BALANCE_WHERE = {
  isHistorical: false,
  status: { notIn: ['CANCELADO', 'DEVUELTO'] },
  paymentStatus: { not: 'PAGADO' },
} satisfies Prisma.OrderWhereInput

export async function openOrdersOf(db: Db, customerId: string): Promise<OpenOrder[]> {
  const rows = await db.order.findMany({ where: { customerId, ...OPEN_BALANCE_WHERE }, select: { number: true, date: true, total: true, paidAmount: true } })
  return rows.map((o) => ({ number: o.number, date: o.date, total: Number(o.total), paid: Number(o.paidAmount) }))
}

/** Aviso de crédito al vender: lanza el estado y el mensaje si hay riesgo y no se confirmó. */
export class CreditWarning extends Error {
  constructor(message: string, public status: CreditStatus) {
    super(message)
  }
}

/**
 * Verifica el crédito del cliente para una venta nueva por `amount` (total con IVA).
 * Si hay riesgo (cupo excedido o pedidos vencidos) y no viene `confirmed`, lanza CreditWarning.
 * Devuelve el estado (o null si la venta no tiene cliente) para dejarlo en auditoría.
 */
export async function checkCredit(db: Db, customerId: string | null | undefined, amount: number, confirmed: boolean): Promise<CreditStatus | null> {
  if (!customerId) return null
  const c = await db.customer.findUnique({ where: { id: customerId }, select: { code: true, name: true, creditLimit: true, creditDays: true, paymentTerms: true } })
  if (!c) return null
  const status = evaluateCredit({
    creditLimit: c.creditLimit === null ? null : Number(c.creditLimit), creditDays: c.creditDays, paymentTerms: c.paymentTerms,
    openOrders: await openOrdersOf(db, customerId), newAmount: amount,
  })
  if (status.warning && !confirmed) throw new CreditWarning(creditMessage(`El cliente ${c.code} · ${c.name}`, status, amount), status)
  return status
}

/** Respuesta 409 que el diálogo convierte en «Confirmar y continuar». */
export function creditResponseBody(e: CreditWarning) {
  return { error: e.message, confirmar: { campo: 'confirmarCredito', mensaje: e.message }, credito: e.status }
}
