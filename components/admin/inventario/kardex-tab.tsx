import type { MovementType, Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { formatCOP, formatDateTime, formatInt } from '@/lib/format'
import type { WarehouseOption } from '@/lib/bodegas'
import { DataTable, Pill } from '@/components/admin/module-ui'

export const MOVE_LABEL: Record<MovementType, string> = {
  SALDO_INICIAL: 'Saldo inicial', ENTRADA: 'Entrada', SALIDA: 'Salida', AJUSTE_POSITIVO: 'Ajuste +', AJUSTE_NEGATIVO: 'Ajuste −',
  RESERVA: 'Reserva', LIBERACION: 'Liberación', DEVOLUCION: 'Devolución', TRASLADO_SALIDA: 'Traslado (sale)', TRASLADO_ENTRADA: 'Traslado (entra)',
}
const OUT: MovementType[] = ['SALIDA', 'AJUSTE_NEGATIVO', 'TRASLADO_SALIDA']

/** Pestaña Kardex: movimientos valorizados (costo unitario y promedio), filtrables por bodega y producto. */
export async function KardexTab({ warehouses, warehouseId, productId, products }: { warehouses: WarehouseOption[]; warehouseId?: string; productId?: string; products: { id: string; sku: string; name: string }[] }) {
  const main = warehouses.find((w) => w.isMain)
  const where: Prisma.InventoryMovementWhereInput = {
    ...(productId ? { productId } : {}),
    ...(warehouseId ? (warehouseId === main?.id ? { OR: [{ warehouseId }, { warehouseId: null }] } : { warehouseId }) : {}),
  }
  const movements = await prisma.inventoryMovement.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: 150,
    select: {
      id: true, type: true, quantity: true, onHandAfter: true, warehouseOnHandAfter: true, unitCost: true, avgCostAfter: true, reason: true, documentRef: true, createdAt: true,
      product: { select: { sku: true } }, warehouse: { select: { name: true } }, user: { select: { name: true, email: true } },
    },
  })
  const fieldClass = 'h-9 rounded-lg border border-input bg-background px-2 text-sm'
  return (
    <div className="space-y-4">
      <form method="get" className="surface-card flex flex-wrap items-end gap-3 p-4">
        <input type="hidden" name="vista" value="kardex" />
        <label className="space-y-1 text-xs font-medium">Bodega
          <select name="bodega" defaultValue={warehouseId ?? ''} className={`${fieldClass} block`}>
            <option value="">Todas</option>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs font-medium">Producto
          <select name="producto" defaultValue={productId ?? ''} className={`${fieldClass} block max-w-xs`}>
            <option value="">Todos</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>)}
          </select>
        </label>
        <button type="submit" className="h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">Filtrar</button>
      </form>
      <DataTable
        title={`Kardex (${movements.length} movimientos más recientes)`}
        subtitle="Saldo bodega = existencias de esa bodega después del movimiento; Saldo total = todas las bodegas. Costo prom. = costo promedio ponderado del producto después del movimiento."
        columns={['Fecha', 'SKU', 'Bodega', 'Tipo', 'Cantidad', 'Saldo bodega', 'Saldo total', 'Costo unit.', 'Costo prom.', 'Motivo', 'Usuario']}
        minWidth={1280}
        empty="No hay movimientos con estos filtros."
        rows={movements.map((m) => ({
          key: m.id,
          cells: [
            <span key="f" className="whitespace-nowrap text-xs">{formatDateTime(m.createdAt)}</span>,
            <span key="s" className="font-mono text-xs font-semibold">{m.product.sku}</span>,
            <span key="b" className="text-xs">{m.warehouse?.name ?? main?.name ?? 'Principal'}</span>,
            <Pill key="t" tone={OUT.includes(m.type) ? 'orange' : m.type === 'SALDO_INICIAL' || m.type === 'RESERVA' || m.type === 'LIBERACION' ? 'muted' : 'turquoise'}>{MOVE_LABEL[m.type]}</Pill>,
            formatInt(m.quantity),
            m.warehouseOnHandAfter == null ? '—' : formatInt(m.warehouseOnHandAfter),
            formatInt(m.onHandAfter),
            <span key="c" className="whitespace-nowrap text-xs">{m.unitCost == null ? '—' : formatCOP(Number(m.unitCost))}</span>,
            <span key="a" className="whitespace-nowrap text-xs">{m.avgCostAfter == null ? '—' : formatCOP(Number(m.avgCostAfter))}</span>,
            <div key="r" className="text-xs"><p>{m.reason}</p>{m.documentRef && <p className="text-muted-foreground">{m.documentRef}</p>}</div>,
            <span key="u" className="text-xs">{m.user?.name ?? (m.user ? m.user.email : 'Sistema')}</span>,
          ],
        }))}
      />
    </div>
  )
}
