import { describe, expect, it } from 'vitest'
import { adjustmentEntryLines, inventoryValue, weightedAverage } from '../lib/costo-promedio'

describe('Costo promedio ponderado', () => {
  it('10 u. a $60.000 + 10 u. a $80.000 = $70.000', () => {
    expect(weightedAverage(10, 60_000, 10, 80_000).toNumber()).toBe(70_000)
  })
  it('pondera por cantidades: 30 u. a $50.000 + 10 u. a $90.000 = $60.000', () => {
    expect(weightedAverage(30, 50_000, 10, 90_000).toNumber()).toBe(60_000)
  })
  it('sin existencias previas o sin costo previo, toma el costo de la entrada', () => {
    expect(weightedAverage(0, 60_000, 5, 75_000).toNumber()).toBe(75_000)
    expect(weightedAverage(-2, 60_000, 5, 75_000).toNumber()).toBe(75_000)
    expect(weightedAverage(8, null, 5, 75_000).toNumber()).toBe(75_000)
  })
  it('redondea a centavos (mitad hacia arriba)', () => {
    // (3 × 10.000 + 1 × 10.001) / 4 = 10.000,25
    expect(weightedAverage(3, 10_000, 1, 10_001).toString()).toBe('10000.25')
    // (2 × 1 + 1 × 2) / 3 = 1,333…
    expect(weightedAverage(2, 1, 1, 2).toString()).toBe('1.33')
  })
  it('una entrada de cero unidades no cambia el promedio', () => {
    expect(weightedAverage(10, 60_000, 0, 999_999).toNumber()).toBe(60_000)
  })
  it('el valor del inventario es cantidad × promedio', () => {
    expect(inventoryValue(12, 70_000)).toBe(840_000)
    expect(inventoryValue(0, 70_000)).toBe(0)
    expect(inventoryValue(5, null)).toBe(0)
  })
  it('ajuste positivo: débito inventario contra sobrantes; negativo: faltantes contra inventario', () => {
    const acc = { inventario: '1435', sobrantes: '4295', faltantes: '5195' }
    expect(adjustmentEntryLines('AJUSTE_POSITIVO', 140_000, acc)).toEqual([
      { accountCode: '1435', debit: 140_000, description: 'Sobrante de inventario' },
      { accountCode: '4295', credit: 140_000, description: 'Sobrante de inventario' },
    ])
    expect(adjustmentEntryLines('AJUSTE_NEGATIVO', 70_000, acc)).toEqual([
      { accountCode: '5195', debit: 70_000, description: 'Faltante de inventario' },
      { accountCode: '1435', credit: 70_000, description: 'Faltante de inventario' },
    ])
    expect(adjustmentEntryLines('AJUSTE_NEGATIVO', 0, acc)).toEqual([])
  })
})
