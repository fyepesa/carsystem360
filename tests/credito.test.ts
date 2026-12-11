import { describe, expect, it } from 'vitest'
import { creditMessage, evaluateCredit, termDaysFor } from '../lib/credito-rules'

const now = new Date('2026-12-11T15:00:00-05:00')
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000)

describe('Control de crédito', () => {
  it('toma el plazo de creditDays o de las condiciones de pago', () => {
    expect(termDaysFor(30, 'Contado')).toBe(30)
    expect(termDaysFor(null, 'Crédito 15 días')).toBe(15)
    expect(termDaysFor(null, 'Contado')).toBe(0)
    expect(termDaysFor(null, null)).toBe(0)
  })

  it('sin saldo ni cupo no hay aviso', () => {
    const s = evaluateCredit({ creditLimit: null, creditDays: 30, paymentTerms: null, openOrders: [], newAmount: 500_000, now })
    expect(s.warning).toBe(false)
    expect(s.available).toBeNull()
  })

  it('avisa si la venta nueva supera el cupo', () => {
    const s = evaluateCredit({
      creditLimit: 1_000_000, creditDays: 30, paymentTerms: null, now, newAmount: 400_000,
      openOrders: [{ number: 'PED-0001', date: daysAgo(5), total: 800_000, paid: 100_000 }],
    })
    expect(s.balance).toBe(700_000)
    expect(s.available).toBe(300_000)
    expect(s.exceedsLimit).toBe(true)
    expect(s.hasOverdue).toBe(false)
    expect(creditMessage('El cliente C001', s, 400_000)).toContain('supera su cupo')
  })

  it('dentro del cupo y sin mora no avisa', () => {
    const s = evaluateCredit({ creditLimit: 1_000_000, creditDays: 30, paymentTerms: null, now, newAmount: 200_000, openOrders: [{ number: 'PED-1', date: daysAgo(10), total: 500_000, paid: 0 }] })
    expect(s.warning).toBe(false)
  })

  it('marca la mora cuando pasó el plazo, aunque no haya cupo definido', () => {
    const s = evaluateCredit({
      creditLimit: null, creditDays: 15, paymentTerms: null, now, newAmount: 100_000,
      openOrders: [
        { number: 'PED-1', date: daysAgo(20), total: 300_000, paid: 0 },
        { number: 'PED-2', date: daysAgo(3), total: 200_000, paid: 0 },
        { number: 'PED-3', date: daysAgo(40), total: 100_000, paid: 100_000 },
      ],
    })
    expect(s.overdueCount).toBe(1)
    expect(s.overdueAmount).toBe(300_000)
    expect(s.oldestOverdueDays).toBe(5)
    expect(s.balance).toBe(500_000)
    expect(s.warning).toBe(true)
    expect(creditMessage('El cliente C002', s, 100_000)).toContain('vencido')
  })

  it('una venta de contado de hoy no figura vencida; la de hace dos días sí', () => {
    const today = evaluateCredit({ creditLimit: null, creditDays: null, paymentTerms: 'Contado', now, newAmount: 0, openOrders: [{ number: 'A', date: now, total: 100, paid: 0 }] })
    expect(today.hasOverdue).toBe(false)
    const old = evaluateCredit({ creditLimit: null, creditDays: null, paymentTerms: 'Contado', now, newAmount: 0, openOrders: [{ number: 'B', date: daysAgo(2), total: 100, paid: 0 }] })
    expect(old.hasOverdue).toBe(true)
  })
})
