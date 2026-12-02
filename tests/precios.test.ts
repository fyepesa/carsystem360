import { describe, expect, it } from 'vitest'
import { maxDiscountPct, priceLine, responseHours, validUntilFrom } from '../lib/price-rules'

// Casos con precios y costos reales del expediente (productos.csv / inventario.csv).
describe('Reglas de precio', () => {
  it('1. Sin descuento, el precio es el de lista del catálogo (FR-101: 2 × 128.000)', () => {
    const r = priceLine({ listPrice: 128000, cost: 82000, quantity: 2, discountPct: 0, minMarginPct: 20 })
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.unitPrice).toBe(128000)
      expect(r.lineTotal).toBe(256000)
      expect(r.marginPct).toBeCloseTo(35.94, 2)
    }
  })

  it('2. Un descuento dentro del margen mínimo se acepta (FR-101, 10 %)', () => {
    const r = priceLine({ listPrice: 128000, cost: 82000, quantity: 1, discountPct: 10, minMarginPct: 20 })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.netUnitPrice).toBe(115200)
  })

  it('3. Un descuento que rompe el margen mínimo se rechaza (EL-402, 15 %)', () => {
    const r = priceLine({ listPrice: 690000, cost: 497000, quantity: 1, discountPct: 15, minMarginPct: 20 })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('margen')
  })

  it('4. El descuento máximo respeta exactamente el margen mínimo (EL-402 ≤ 9,96 %)', () => {
    const max = maxDiscountPct(690000, 497000, 20)
    expect(max).toBeCloseTo(9.96, 2)
    expect(priceLine({ listPrice: 690000, cost: 497000, quantity: 1, discountPct: max, minMarginPct: 20 }).ok).toBe(true)
    expect(priceLine({ listPrice: 690000, cost: 497000, quantity: 1, discountPct: max + 0.05, minMarginPct: 20 }).ok).toBe(false)
  })

  it('5. Sin costo conocido no se permite descuento, y la cantidad debe ser válida', () => {
    expect(priceLine({ listPrice: 59000, cost: null, quantity: 1, discountPct: 5, minMarginPct: 20 }).ok).toBe(false)
    expect(priceLine({ listPrice: 59000, cost: null, quantity: 0, discountPct: 0, minMarginPct: 20 }).ok).toBe(false)
    expect(priceLine({ listPrice: 59000, cost: null, quantity: 3, discountPct: 0, minMarginPct: 20 }).ok).toBe(true)
  })

  it('6. Vigencia y tiempo de respuesta se calculan desde la hora de entrada', () => {
    const t0 = new Date('2026-12-02T15:00:00Z')
    expect(validUntilFrom(t0, 15).toISOString()).toBe('2026-12-17T15:00:00.000Z')
    expect(responseHours(t0, new Date('2026-12-02T15:00:03Z'))).toBe(0)
    expect(responseHours(t0, new Date('2026-12-02T19:00:00Z'))).toBe(4)
  })
})
