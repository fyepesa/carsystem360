// Costo promedio ponderado (método permanente, NIC 2 / Decreto 2420 de 2015 para pymes).
//
// Cada entrada de mercancía con costo recalcula el promedio del producto con todas sus bodegas:
//   nuevo promedio = (existencias previas × promedio previo + cantidad que entra × costo de entrada)
//                    ÷ (existencias previas + cantidad que entra)
// Las salidas (ventas, traslados, ajustes negativos) salen al promedio vigente y no lo cambian.
// Los traslados entre bodegas tampoco lo cambian: el costo es uno solo por producto.
import { Prisma } from '@prisma/client'

type Num = Prisma.Decimal | number | string

const D = (v: Num) => new Prisma.Decimal(v)

/**
 * Promedio después de una entrada. Si no había existencias (o eran negativas por un error previo)
 * o no había costo, el nuevo promedio es el costo de la entrada.
 */
export function weightedAverage(prevQty: number, prevCost: Num | null | undefined, inQty: number, inCost: Num): Prisma.Decimal {
  if (inQty <= 0) return prevCost == null ? D(inCost).toDecimalPlaces(2) : D(prevCost).toDecimalPlaces(2)
  if (prevQty <= 0 || prevCost == null) return D(inCost).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
  const total = D(prevCost).times(prevQty).plus(D(inCost).times(inQty))
  return total.dividedBy(prevQty + inQty).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
}

/** Valor del inventario a costo promedio. */
export function inventoryValue(qty: number, avgCost: Num | null | undefined): number {
  if (avgCost == null || qty <= 0) return 0
  return D(avgCost).times(qty).toDecimalPlaces(2).toNumber()
}

/** Asiento de un ajuste de inventario: sobrante (débito inventario) o faltante (crédito inventario). */
export function adjustmentEntryLines(
  kind: 'AJUSTE_POSITIVO' | 'AJUSTE_NEGATIVO',
  value: number,
  accounts: { inventario: string; sobrantes: string; faltantes: string },
) {
  if (value <= 0) return []
  return kind === 'AJUSTE_POSITIVO'
    ? [
        { accountCode: accounts.inventario, debit: value, description: 'Sobrante de inventario' },
        { accountCode: accounts.sobrantes, credit: value, description: 'Sobrante de inventario' },
      ]
    : [
        { accountCode: accounts.faltantes, debit: value, description: 'Faltante de inventario' },
        { accountCode: accounts.inventario, credit: value, description: 'Faltante de inventario' },
      ]
}
