import { describe, expect, it } from 'vitest'
import { hasPermission } from '../lib/rbac'
import { marginLimits, marginWarning } from '../lib/marketing-rules'

describe('Descuentos por segmento y oferta: quién los cambia y aviso de margen', () => {
  it('1. Administración y Gerencia cambian descuentos y oferta; el precio de lista sigue siendo solo de Gerencia', () => {
    expect(hasPermission('ADMIN', 'pricing.promotions')).toBe(true)
    expect(hasPermission('GERENCIA', 'pricing.promotions')).toBe(true)
    for (const r of ['MARKETING', 'ASESOR', 'COORDINACION', 'BODEGA', 'LOGISTICA', 'CLIENTE']) expect(hasPermission(r, 'pricing.promotions')).toBe(false)
    expect(hasPermission('ADMIN', 'catalog.price')).toBe(false)
    expect(hasPermission('GERENCIA', 'catalog.price')).toBe(true)
  })

  it('2. Avisa en qué referencias el margen mínimo limita el descuento (datos del expediente)', () => {
    const products = [
      { sku: 'FR-101', listPrice: 128000, cost: 82000 }, // máx. 19,92 %
      { sku: 'EL-402', listPrice: 690000, cost: 497000 }, // máx. 9,96 %
      { sku: 'XX-000', listPrice: 100000, cost: null },
    ]
    expect(marginLimits(products, 10, 20).map((l) => l.sku)).toEqual(['EL-402'])
    expect(marginLimits(products, 25, 20).map((l) => l.sku)).toEqual(['FR-101', 'EL-402'])
    expect(marginLimits(products, 5, 20)).toEqual([])
    expect(marginLimits(products, 0, 20)).toEqual([])
    const w = marginWarning(marginLimits(products, 10, 20), 10, 20)!
    expect(w).toContain('EL-402 (máx. 9,96 %)')
    expect(marginWarning([], 10, 20)).toBeNull()
  })
})
