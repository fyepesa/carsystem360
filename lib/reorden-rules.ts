// Punto de reorden (reglas puras, sin base de datos: se prueban en tests/reorden.test.ts).
//
// Un producto necesita compra cuando lo disponible (existencias − reservado) más lo que ya viene en
// órdenes de compra abiertas no supera el stock mínimo. La cantidad sugerida lleva el inventario al
// stock objetivo = 2 × mínimo (el mínimo más un colchón igual), descontando lo que ya está pedido.
export interface ReorderProduct {
  id: string
  sku: string
  name: string
  stockOnHand: number
  stockReserved: number
  minStock: number
  /** Unidades pendientes de recibir en órdenes de compra BORRADOR o ENVIADA. */
  onOrder: number
  cost: number | null
  supplierId: string | null
  supplierName: string | null
  leadTimeDays: number | null
}

export type ReorderLevel = 'AGOTADO' | 'BAJO'

export interface ReorderLine extends ReorderProduct {
  available: number
  target: number
  suggested: number
  level: ReorderLevel
}

export function reorderLine(p: ReorderProduct): ReorderLine | null {
  if (!(p.minStock > 0)) return null
  const available = p.stockOnHand - p.stockReserved
  const onOrder = Math.max(0, p.onOrder)
  if (available + onOrder > p.minStock) return null
  const target = p.minStock * 2
  const suggested = Math.max(1, target - available - onOrder)
  return { ...p, onOrder, available, target, suggested, level: available <= 0 ? 'AGOTADO' : 'BAJO' }
}

export interface SupplierGroup {
  supplierId: string | null
  supplierName: string
  leadTimeDays: number | null
  lines: ReorderLine[]
  estimatedCost: number
}

/** Agrupa por proveedor (una orden sugerida por proveedor); los agotados primero. */
export function groupBySupplier(products: ReorderProduct[]): SupplierGroup[] {
  const groups = new Map<string, SupplierGroup>()
  for (const p of products) {
    const line = reorderLine(p)
    if (!line) continue
    const key = p.supplierId ?? '__sin_proveedor__'
    const g = groups.get(key) ?? { supplierId: p.supplierId, supplierName: p.supplierName ?? 'Sin proveedor asignado', leadTimeDays: p.leadTimeDays, lines: [], estimatedCost: 0 }
    g.lines.push(line)
    g.estimatedCost += line.suggested * (line.cost ?? 0)
    groups.set(key, g)
  }
  const rank = (l: ReorderLine) => (l.level === 'AGOTADO' ? 0 : 1)
  for (const g of groups.values()) g.lines.sort((a, b) => rank(a) - rank(b) || a.available - b.available || a.sku.localeCompare(b.sku))
  return [...groups.values()].sort((a, b) => (a.supplierId ? 0 : 1) - (b.supplierId ? 0 : 1) || a.supplierName.localeCompare(b.supplierName))
}
