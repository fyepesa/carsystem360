// Control de crédito al vender (reglas puras: tests/credito.test.ts).
//
// Saldo = suma de (total − pagado) de los pedidos no históricos, no cancelados ni devueltos y no pagados.
// Vencido = pedidos con saldo cuya fecha + plazo del cliente ya pasó (plazo: creditDays, o el de las
// condiciones «Crédito N días»; «Contado» = 0 días, vence al día siguiente).
// El cupo (creditLimit) es opcional: sin cupo definido solo se revisa la cartera vencida.
// Es un AVISO: quien vende puede confirmar y continuar; la venta sobre cupo queda en auditoría.

export interface OpenOrder {
  number: string
  date: Date
  total: number
  paid: number
}

export interface CreditInput {
  creditLimit: number | null
  creditDays: number | null
  paymentTerms: string | null
  openOrders: OpenOrder[]
  newAmount: number
  now?: Date
}

export interface CreditStatus {
  termDays: number
  balance: number
  overdueAmount: number
  overdueCount: number
  oldestOverdueDays: number
  limit: number | null
  available: number | null
  exceedsLimit: boolean
  hasOverdue: boolean
  warning: boolean
}

const DAY = 86_400_000
const round2 = (n: number) => Math.round(n * 100) / 100

export function termDaysFor(creditDays: number | null, paymentTerms: string | null): number {
  if (creditDays != null && creditDays >= 0) return creditDays
  const m = /(\d+)\s*d[ií]as?/i.exec(paymentTerms ?? '')
  return m ? Number(m[1]) : 0
}

export function evaluateCredit(i: CreditInput): CreditStatus {
  const now = i.now ?? new Date()
  const termDays = termDaysFor(i.creditDays, i.paymentTerms)
  let balance = 0
  let overdueAmount = 0
  let overdueCount = 0
  let oldestOverdueDays = 0
  for (const o of i.openOrders) {
    const due = Math.max(0, round2(o.total - o.paid))
    if (due <= 0) continue
    balance += due
    // Vence al final del día del plazo: una venta de contado de hoy no figura vencida hasta mañana.
    const dueAt = o.date.getTime() + (termDays + 1) * DAY
    if (now.getTime() > dueAt) {
      overdueAmount += due
      overdueCount++
      oldestOverdueDays = Math.max(oldestOverdueDays, Math.floor((now.getTime() - dueAt) / DAY) + 1)
    }
  }
  balance = round2(balance)
  overdueAmount = round2(overdueAmount)
  const limit = i.creditLimit != null && i.creditLimit > 0 ? i.creditLimit : null
  const available = limit === null ? null : round2(limit - balance)
  const exceedsLimit = limit !== null && balance + i.newAmount > limit
  const hasOverdue = overdueCount > 0
  return { termDays, balance, overdueAmount, overdueCount, oldestOverdueDays, limit, available, exceedsLimit, hasOverdue, warning: exceedsLimit || hasOverdue }
}

const cop = (n: number) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n)

/** Mensaje para quien vende (vacío si no hay aviso). */
export function creditMessage(customer: string, s: CreditStatus, newAmount: number): string {
  if (!s.warning) return ''
  const parts: string[] = []
  if (s.exceedsLimit && s.limit !== null) {
    parts.push(`supera su cupo de crédito: cupo ${cop(s.limit)}, saldo actual ${cop(s.balance)} y esta venta ${cop(newAmount)} (excede en ${cop(s.balance + newAmount - s.limit)})`)
  }
  if (s.hasOverdue) {
    parts.push(`tiene ${s.overdueCount} pedido(s) vencido(s) por ${cop(s.overdueAmount)} (el más antiguo con ${s.oldestOverdueDays} día(s) de mora)`)
  }
  return `${customer} ${parts.join(' y ')}. ¿Desea registrar la venta de todos modos? Quedará en auditoría.`
}
