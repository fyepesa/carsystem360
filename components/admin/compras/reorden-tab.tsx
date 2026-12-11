import { loadReorderGroups } from '@/lib/reorden'
import { formatCOP, formatInt } from '@/lib/format'
import { LineItemsDialog, type LineProduct } from '@/components/admin/line-items-dialog'
import { DataTable, LoadError, Pill } from '@/components/admin/module-ui'

/**
 * Punto de reorden: productos cuyo disponible más lo que ya viene en órdenes abiertas no supera el mínimo.
 * Una orden sugerida por proveedor (queda en BORRADOR, se puede ajustar antes de crearla).
 */
export async function ReordenTab({ canManage, products }: { canManage: boolean; products: LineProduct[] }) {
  let groups: Awaited<ReturnType<typeof loadReorderGroups>>
  try {
    groups = await loadReorderGroups()
  } catch (e) {
    console.error('No se pudo calcular el punto de reorden', e)
    return <LoadError what="el punto de reorden" />
  }
  const total = groups.reduce((s, g) => s + g.lines.length, 0)

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Entra a la lista todo producto con stock mínimo definido cuyo disponible (existencias − reservado) más lo pendiente de recibir no supera el mínimo.
        La cantidad sugerida lleva el inventario a dos veces el mínimo. Cuando una venta o una salida deja un producto en este punto, el sistema avisa en la campana a compras y bodega.
      </p>
      {total === 0 && (
        <section className="surface-card p-6 text-sm text-muted-foreground">Ningún producto está en el punto de reorden. El inventario cubre los mínimos definidos en el catálogo.</section>
      )}
      {groups.map((g) => (
        <div key={g.supplierId ?? 'sin'} className="space-y-3">
          <DataTable
            title={`${g.supplierName} (${g.lines.length})`}
            subtitle={`${g.leadTimeDays != null ? `Entrega en ${g.leadTimeDays} días. ` : ''}Costo estimado de la orden sugerida: ${formatCOP(g.estimatedCost)}.`}
            columns={['Producto', 'Disponible', 'Mínimo', 'En camino', 'Sugerido', 'Costo estimado', 'Nivel']}
            minWidth={880}
            rows={g.lines.map((l) => ({
              key: l.id,
              cells: [
                <div key="p"><p className="font-mono text-xs font-semibold">{l.sku}</p><p className="text-xs">{l.name}</p></div>,
                <span key="d" className={`text-xs ${l.available <= 0 ? 'font-semibold text-destructive' : ''}`}>{formatInt(l.available)}</span>,
                <span key="m" className="text-xs">{formatInt(l.minStock)}</span>,
                <span key="c" className="text-xs">{formatInt(l.onOrder)}</span>,
                <span key="s" className="text-xs font-semibold">{formatInt(l.suggested)}</span>,
                <span key="e" className="whitespace-nowrap text-xs">{l.cost != null ? formatCOP(l.cost * l.suggested) : 'Sin costo'}</span>,
                <Pill key="n" tone={l.level === 'AGOTADO' ? 'red' : 'orange'}>{l.level === 'AGOTADO' ? 'Agotado' : 'Bajo mínimo'}</Pill>,
              ],
            }))}
          />
          {canManage && g.supplierId && (
            <div className="flex justify-end">
              <LineItemsDialog
                label={`Crear orden sugerida a ${g.supplierName}`}
                title={`Orden de compra sugerida · ${g.supplierName}`}
                description="Cantidades y costos sugeridos por el punto de reorden; ajústelos si hace falta. Queda en borrador con número automático."
                endpoint="/api/compras/ordenes"
                products={products}
                priceKind="cost"
                initialLines={g.lines.map((l) => ({ productId: l.id, quantity: l.suggested, unitPrice: l.cost ?? undefined }))}
                initialHeader={{ supplierId: g.supplierId, notes: 'Orden sugerida por el punto de reorden.' }}
                headerFields={[
                  { name: 'supplierId', label: 'Proveedor', type: 'select', required: true, options: [{ value: g.supplierId, label: g.supplierName }] },
                  { name: 'notes', label: 'Notas', type: 'textarea' },
                ]}
                submitLabel="Crear orden"
                variant="outline"
              />
            </div>
          )}
          {canManage && !g.supplierId && (
            <p className="text-right text-xs text-muted-foreground">Asigne un proveedor activo a estos productos en el catálogo para generar la orden sugerida.</p>
          )}
        </div>
      ))}
    </div>
  )
}
