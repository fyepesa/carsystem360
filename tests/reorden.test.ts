import { describe, expect, it } from 'vitest'
import { groupBySupplier, reorderLine, type ReorderProduct } from '../lib/reorden-rules'

const base: ReorderProduct = {
  id: 'p1', sku: 'FR-001', name: 'Pastilla de freno', stockOnHand: 10, stockReserved: 0, minStock: 5, onOrder: 0,
  cost: 60_000, supplierId: 's1', supplierName: 'Frenos SAS', leadTimeDays: 3,
}

describe('Punto de reorden', () => {
  it('no sugiere nada si lo disponible supera el mínimo', () => {
    expect(reorderLine(base)).toBeNull()
  })

  it('ignora productos sin mínimo definido', () => {
    expect(reorderLine({ ...base, minStock: 0, stockOnHand: 0 })).toBeNull()
  })

  it('cuenta lo reservado: 10 en bodega con 6 reservados deja 4 disponibles (bajo el mínimo de 5)', () => {
    const l = reorderLine({ ...base, stockReserved: 6 })
    expect(l).not.toBeNull()
    expect(l!.available).toBe(4)
    expect(l!.level).toBe('BAJO')
    expect(l!.suggested).toBe(6) // objetivo 10 − 4
  })

  it('en el mínimo exacto ya pide compra', () => {
    expect(reorderLine({ ...base, stockOnHand: 5 })?.suggested).toBe(5)
  })

  it('descuenta lo que ya viene en órdenes abiertas', () => {
    expect(reorderLine({ ...base, stockOnHand: 2, onOrder: 3 })?.suggested).toBe(5)
    expect(reorderLine({ ...base, stockOnHand: 2, onOrder: 8 })).toBeNull()
  })

  it('agotado cuando no queda disponible', () => {
    expect(reorderLine({ ...base, stockOnHand: 3, stockReserved: 3 })?.level).toBe('AGOTADO')
  })

  it('agrupa por proveedor con costo estimado y deja al final los que no tienen proveedor', () => {
    const groups = groupBySupplier([
      { ...base, id: 'a', sku: 'A', stockOnHand: 1 },
      { ...base, id: 'b', sku: 'B', stockOnHand: 0 },
      { ...base, id: 'c', sku: 'C', stockOnHand: 0, supplierId: null, supplierName: null },
      { ...base, id: 'd', sku: 'D' },
    ])
    expect(groups).toHaveLength(2)
    expect(groups[0].supplierName).toBe('Frenos SAS')
    expect(groups[0].lines.map((l) => l.sku)).toEqual(['B', 'A'])
    expect(groups[0].estimatedCost).toBe((10 + 9) * 60_000)
    expect(groups[1].supplierId).toBeNull()
  })
})
