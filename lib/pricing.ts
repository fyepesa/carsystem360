// Cálculo autoritativo de líneas y totales en servidor (no se confía en los totales del cliente).
import { z } from 'zod'
import type { Prisma, PrismaClient } from '@prisma/client'

type Tx = PrismaClient | Prisma.TransactionClient

export const lineSchema = z.object({
  productId: z.string({ error: 'Seleccione el producto.' }).min(1, { message: 'Seleccione el producto.' }),
  quantity: z.coerce.number({ error: 'Cantidad inválida.' }).int({ message: 'La cantidad debe ser entera.' }).min(1, { message: 'La cantidad debe ser mayor que cero.' }).max(100000),
  unitPrice: z.coerce.number({ error: 'Precio inválido.' }).min(0, { message: 'El precio no puede ser negativo.' }).max(1_000_000_000),
  discountPct: z.coerce.number().min(0).max(100).default(0),
})
export const itemsSchema = z.array(lineSchema).min(1, { message: 'Agregue al menos un producto.' }).max(100)

export type LineInput = z.infer<typeof lineSchema>

export interface ComputedLine {
  productId: string
  sku: string
  name: string
  description: string
  quantity: number
  unitPrice: number
  discountPct: number
  lineTotal: number
  taxRate: number
  stockOnHand: number
  stockReserved: number
}

export interface Computed {
  lines: ComputedLine[]
  subtotal: number
  discount: number
  tax: number
  total: number
}

const round = (n: number) => Math.round(n * 100) / 100

/** Valida productos y calcula totales. `withTax` aplica el IVA de cada producto (cotizaciones/pedidos). */
export async function computeLines(tx: Tx, items: LineInput[], withTax: boolean): Promise<Computed | { error: string }> {
  const ids = [...new Set(items.map((i) => i.productId))]
  const products = await tx.product.findMany({
    where: { id: { in: ids }, deletedAt: null },
    select: { id: true, sku: true, name: true, taxRate: true, stockOnHand: true, stockReserved: true },
  })
  const map = new Map(products.map((p) => [p.id, p]))
  if (map.size !== ids.length) return { error: 'Uno o más productos no existen o están inactivos.' }

  const lines: ComputedLine[] = []
  let subtotal = 0
  let discount = 0
  let tax = 0
  for (const i of items) {
    const p = map.get(i.productId)!
    const gross = i.quantity * i.unitPrice
    const lineDiscount = gross * (i.discountPct / 100)
    const base = gross - lineDiscount
    const rate = withTax ? Number(p.taxRate) : 0
    const lineTax = base * (rate / 100)
    subtotal += gross
    discount += lineDiscount
    tax += lineTax
    lines.push({
      productId: p.id, sku: p.sku, name: p.name, description: p.name,
      quantity: i.quantity, unitPrice: round(i.unitPrice), discountPct: i.discountPct, lineTotal: round(base),
      taxRate: rate, stockOnHand: p.stockOnHand, stockReserved: p.stockReserved,
    })
  }
  return { lines, subtotal: round(subtotal), discount: round(discount), tax: round(tax), total: round(subtotal - discount + tax) }
}
