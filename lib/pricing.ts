// Cálculo autoritativo de líneas y totales en servidor (no se confía en precios ni totales del cliente).
import { z } from 'zod'
import type { Prisma, PrismaClient } from '@prisma/client'
import { priceLine, round2 } from '@/lib/price-rules'

type Tx = PrismaClient | Prisma.TransactionClient

export const lineSchema = z.object({
  productId: z.string({ error: 'Seleccione el producto.' }).min(1, { message: 'Seleccione el producto.' }),
  quantity: z.coerce.number({ error: 'Cantidad inválida.' }).int({ message: 'La cantidad debe ser entera.' }).min(1, { message: 'La cantidad debe ser mayor que cero.' }).max(100000),
  // En ventas (cotizaciones y pedidos) este valor se IGNORA: el precio sale del catálogo.
  // Solo las órdenes de compra lo usan, como costo pactado con el proveedor.
  unitPrice: z.coerce.number({ error: 'Precio inválido.' }).min(0, { message: 'El precio no puede ser negativo.' }).max(1_000_000_000).default(0),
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
  /** Costo del catálogo en el momento del cálculo (se guarda en la línea del pedido). */
  unitCost: number | null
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

export type PricingOptions =
  /** Venta: precio de lista del catálogo; descuento solo con permiso y sin romper el margen mínimo. */
  | { mode: 'sale'; withTax: boolean; allowDiscount: boolean; minMarginPct: number }
  /** Compra: el costo lo digita quien crea la orden de compra. */
  | { mode: 'purchase' }

/** Valida productos y calcula totales en servidor. */
export async function computeLines(tx: Tx, items: LineInput[], opts: PricingOptions): Promise<Computed | { error: string }> {
  const ids = [...new Set(items.map((i) => i.productId))]
  const products = await tx.product.findMany({
    where: { id: { in: ids }, deletedAt: null },
    select: { id: true, sku: true, name: true, price: true, cost: true, taxRate: true, stockOnHand: true, stockReserved: true },
  })
  const map = new Map(products.map((p) => [p.id, p]))
  if (map.size !== ids.length) return { error: 'Uno o más productos no existen o están inactivos.' }

  const lines: ComputedLine[] = []
  let subtotal = 0
  let discount = 0
  let tax = 0
  for (const i of items) {
    const p = map.get(i.productId)!
    let unitPrice: number
    let discountPct = 0
    if (opts.mode === 'sale') {
      if (i.discountPct > 0 && !opts.allowDiscount) return { error: 'No tiene permiso para aplicar descuentos. Cree la cotización a precio de lista y use «Pedir descuento» para que Coordinación o Gerencia lo apruebe.' }
      const r = priceLine({
        listPrice: Number(p.price), cost: p.cost === null ? null : Number(p.cost),
        quantity: i.quantity, discountPct: i.discountPct, minMarginPct: opts.minMarginPct,
      })
      if (!r.ok) return { error: `${p.sku}: ${r.error}` }
      unitPrice = r.unitPrice
      discountPct = r.discountPct
    } else {
      unitPrice = i.unitPrice
    }
    const gross = i.quantity * unitPrice
    const lineDiscount = gross * (discountPct / 100)
    const base = gross - lineDiscount
    const rate = opts.mode === 'sale' && opts.withTax ? Number(p.taxRate) : 0
    const lineTax = base * (rate / 100)
    subtotal += gross
    discount += lineDiscount
    tax += lineTax
    lines.push({
      productId: p.id, sku: p.sku, name: p.name, description: p.name,
      quantity: i.quantity, unitPrice: round2(unitPrice), discountPct, lineTotal: round2(base),
      taxRate: rate, unitCost: p.cost === null ? null : Number(p.cost), stockOnHand: p.stockOnHand, stockReserved: p.stockReserved,
    })
  }
  return { lines, subtotal: round2(subtotal), discount: round2(discount), tax: round2(tax), total: round2(subtotal - discount + tax) }
}
