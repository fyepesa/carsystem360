// Asientos de inventario que no nacen de una factura: ajustes autorizados por conteo físico.
// (Las compras entran por la cuenta por pagar y el costo de venta sale con la factura, ver ventas.ts.)
import type { Prisma } from '@prisma/client'
import type { ConfigContable } from '@/lib/contabilidad/config'
import { postEntry, toNumber } from '@/lib/contabilidad/asientos'
import { round2 } from '@/lib/contabilidad/reglas'
import { adjustmentEntryLines } from '@/lib/costo-promedio'

type Tx = Prisma.TransactionClient

/** Comprobante AI de un movimiento AJUSTE_POSITIVO / AJUSTE_NEGATIVO, valorizado a su costo promedio. Idempotente. */
export async function postInventoryAdjustment(tx: Tx, movementId: string, cfg: ConfigContable) {
  const m = await tx.inventoryMovement.findUnique({
    where: { id: movementId },
    select: { id: true, type: true, quantity: true, unitCost: true, createdAt: true, documentRef: true, product: { select: { sku: true } }, warehouse: { select: { name: true } } },
  })
  if (!m || (m.type !== 'AJUSTE_POSITIVO' && m.type !== 'AJUSTE_NEGATIVO') || m.unitCost == null) return null
  const value = round2(m.quantity * toNumber(m.unitCost))
  const c = cfg.cuentas
  const lines = adjustmentEntryLines(m.type, value, { inventario: c.inventario, sobrantes: c.sobrantesInventario, faltantes: c.faltantesInventario })
  if (lines.length === 0) return null
  return postEntry(tx, {
    type: 'AI',
    date: m.createdAt,
    description: `${m.type === 'AJUSTE_POSITIVO' ? 'Sobrante' : 'Faltante'} de inventario ${m.product.sku}: ${m.quantity} u.${m.warehouse ? ` en ${m.warehouse.name}` : ''}`,
    lines,
    sourceType: 'AJUSTE_INVENTARIO',
    sourceId: m.id,
    sourceKey: `AJUSTE_INVENTARIO:${m.id}`,
    documentRef: m.documentRef ?? undefined,
  })
}
