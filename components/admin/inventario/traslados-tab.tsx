import { prisma } from '@/lib/db'
import { formatDateTime, formatInt } from '@/lib/format'
import { warehouseOptions, type WarehouseOption } from '@/lib/bodegas'
import { LineItemsDialog, type LineProduct } from '@/components/admin/line-items-dialog'
import { DataTable } from '@/components/admin/module-ui'

/** Pestaña Traslados: movimiento de unidades disponibles entre bodegas (Bodega y Administrador). */
export async function TrasladosTab({ canMove, warehouses, products }: { canMove: boolean; warehouses: WarehouseOption[]; products: LineProduct[] }) {
  const transfers = await prisma.stockTransfer.findMany({
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: {
      id: true, number: true, createdAt: true, notes: true, userName: true,
      fromWarehouse: { select: { name: true } }, toWarehouse: { select: { name: true } },
      items: { select: { quantity: true, product: { select: { sku: true } } } },
    },
  })
  const opts = warehouseOptions(warehouses)
  return (
    <div className="space-y-4">
      {canMove && opts.length > 1 && (
        <div className="flex justify-end">
          <LineItemsDialog
            label="Nuevo traslado"
            title="Trasladar entre bodegas"
            description="Solo se trasladan unidades disponibles (existencias − reservadas) de la bodega de origen. El costo promedio no cambia."
            endpoint="/api/inventario/traslados"
            products={products}
            priceKind="none"
            quantityLabel="Unidades"
            headerFields={[
              { name: 'fromWarehouseId', label: 'Bodega de origen', type: 'select', required: true, options: opts },
              { name: 'toWarehouseId', label: 'Bodega de destino', type: 'select', required: true, options: opts },
              { name: 'notes', label: 'Notas', type: 'textarea' },
            ]}
            submitLabel="Registrar traslado"
          />
        </div>
      )}
      {opts.length < 2 && (
        <p className="surface-card p-4 text-sm text-muted-foreground">Para trasladar mercancía se necesitan al menos dos bodegas activas. Créelas en la pestaña Bodegas.</p>
      )}
      <DataTable
        title={`Traslados (${transfers.length})`}
        subtitle="Cada traslado deja una salida en la bodega de origen y una entrada en la de destino (ver Kardex)."
        columns={['Número', 'Fecha', 'Origen → destino', 'Productos', 'Unidades', 'Usuario', 'Notas']}
        minWidth={900}
        empty="Aún no hay traslados."
        rows={transfers.map((t) => ({
          key: t.id,
          cells: [
            <span key="n" className="font-mono text-xs font-semibold">{t.number}</span>,
            <span key="f" className="whitespace-nowrap text-xs">{formatDateTime(t.createdAt)}</span>,
            <span key="o" className="text-xs">{t.fromWarehouse.name} → {t.toWarehouse.name}</span>,
            <span key="p" className="text-xs">{t.items.map((i) => `${i.product.sku} × ${i.quantity}`).join(', ')}</span>,
            formatInt(t.items.reduce((s, i) => s + i.quantity, 0)),
            <span key="u" className="text-xs">{t.userName ?? '—'}</span>,
            <span key="x" className="text-xs text-muted-foreground">{t.notes ?? '—'}</span>,
          ],
        }))}
      />
    </div>
  )
}
