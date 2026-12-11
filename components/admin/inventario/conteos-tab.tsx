import type { CountLineStatus } from '@prisma/client'
import { prisma } from '@/lib/db'
import { formatDate, formatInt } from '@/lib/format'
import { warehouseOptions, type WarehouseOption } from '@/lib/bodegas'
import { ActionDialog } from '@/components/admin/action-dialog'
import { LineItemsDialog, type LineProduct } from '@/components/admin/line-items-dialog'
import { DataTable, Pill, type PillTone } from '@/components/admin/module-ui'

const LINE_STATUS: Record<CountLineStatus, { label: string; tone: PillTone }> = {
  SIN_DIFERENCIA: { label: 'Sin diferencia', tone: 'turquoise' },
  PENDIENTE_INVESTIGACION: { label: 'Pendiente de investigación', tone: 'orange' },
  EN_INVESTIGACION: { label: 'En investigación', tone: 'electric' },
  JUSTIFICADA: { label: 'Justificada (sin ajuste)', tone: 'navy' },
  AJUSTE_AUTORIZADO: { label: 'Ajuste autorizado', tone: 'turquoise' },
}

/** Pestaña Conteos: conteo físico por bodega y gestión de diferencias (investigar → justificar o ajustar). */
export async function ConteosTab({ canCount, canApprove, warehouses, products, warehouseId }: { canCount: boolean; canApprove: boolean; warehouses: WarehouseOption[]; products: LineProduct[]; warehouseId?: string }) {
  const main = warehouses.find((w) => w.isMain)?.id
  const where = warehouseId ? (warehouseId === main ? { count: { OR: [{ warehouseId }, { warehouseId: null }] } } : { count: { warehouseId } }) : {}
  const lines = await prisma.inventoryCountLine.findMany({
    where,
    orderBy: [{ status: 'asc' }, { difference: 'asc' }],
    take: 300,
    select: {
      id: true, systemQty: true, physicalQty: true, difference: true, status: true, resolutionNote: true,
      count: { select: { code: true, countDate: true, warehouse: { select: { name: true } } } }, product: { select: { sku: true, name: true, cost: true } },
    },
  })
  const mainName = warehouses.find((w) => w.isMain)?.name ?? 'Bodega principal'
  const totalSystem = lines.reduce((s, l) => s + l.systemQty, 0)
  const totalPhysical = lines.reduce((s, l) => s + l.physicalQty, 0)
  const opts = warehouseOptions(warehouses)
  return (
    <div className="space-y-4">
      {canCount && (
        <div className="flex justify-end">
          <LineItemsDialog
            label="Registrar conteo"
            title="Registrar conteo físico"
            description="Digite lo contado en la bodega. El sistema compara con sus existencias en este momento; las diferencias quedan pendientes de investigación y no cambian el stock."
            endpoint="/api/inventario/conteos"
            products={products}
            priceKind="none"
            allowZero
            quantityLabel="Contado"
            headerFields={[
              { name: 'warehouseId', label: 'Bodega contada', type: 'select', required: true, options: opts },
              { name: 'notes', label: 'Notas', type: 'textarea' },
            ]}
            submitLabel="Registrar conteo"
          />
        </div>
      )}
      <DataTable
        title="Diferencias del conteo físico"
        subtitle={`Sistema ${formatInt(totalSystem)} u. · Físico ${formatInt(totalPhysical)} u. · Diferencia ${formatInt(totalPhysical - totalSystem)} u. Bodega investiga; Gerencia o Administrador deciden si se justifica o se ajusta. El ajuste se aplica en la bodega del conteo, al costo promedio, y Contabilidad lo registra como sobrante o faltante.`}
        columns={['Producto', 'Bodega', 'Sistema', 'Físico', 'Diferencia', 'Estado', 'Notas', 'Acción']}
        minWidth={1080}
        empty="No hay líneas de conteo registradas."
        rows={lines.map((l) => {
          const st = LINE_STATUS[l.status]
          const open = l.status === 'PENDIENTE_INVESTIGACION' || l.status === 'EN_INVESTIGACION'
          const value = l.product.cost != null ? Math.abs(l.difference) * Number(l.product.cost) : null
          return {
            key: l.id,
            cells: [
              <div key="p"><p className="font-mono text-xs font-semibold">{l.product.sku}</p><p className="text-xs text-muted-foreground">{l.product.name} · {l.count.code} · {formatDate(l.count.countDate)}</p></div>,
              <span key="b" className="text-xs">{l.count.warehouse?.name ?? mainName}</span>,
              formatInt(l.systemQty),
              formatInt(l.physicalQty),
              <span key="d" className={`font-semibold ${l.difference < 0 ? 'text-destructive' : l.difference > 0 ? 'text-turquoise' : ''}`}>{l.difference > 0 ? '+' : ''}{formatInt(l.difference)}</span>,
              <Pill key="st" tone={st.tone}>{st.label}</Pill>,
              <p key="nt" className="max-w-xs whitespace-pre-line text-xs text-muted-foreground">{l.resolutionNote ?? '—'}</p>,
              <div key="ac" className="flex flex-col gap-1.5">
                {canCount && l.status === 'PENDIENTE_INVESTIGACION' && (
                  <ActionDialog label="Investigar" title={`Investigar diferencia de ${l.product.sku}`} description={`Sistema ${l.systemQty} u. vs. físico ${l.physicalQty} u. El stock no cambia en este paso.`}
                    endpoint={`/api/inventario/conteo/${l.id}`} method="PATCH" fixed={{ action: 'investigar' }} icon="search" variant="outline" size="sm"
                    fields={[{ name: 'note', label: 'Hallazgos o pasos de la investigación', type: 'textarea', required: true, full: true }]} submitLabel="Marcar en investigación" />
                )}
                {canApprove && open && (
                  <ActionDialog label="Resolver" title={`Resolver diferencia de ${l.product.sku}`}
                    description={`Diferencia ${l.difference > 0 ? '+' : ''}${l.difference} u. en ${l.count.warehouse?.name ?? mainName}${value != null ? ` (≈ ${Math.round(value).toLocaleString('es-CO')} COP a costo promedio)` : ''}. "Ajuste autorizado" aplica esa diferencia al stock de la bodega; "Justificada" la cierra sin tocar el stock.`}
                    endpoint={`/api/inventario/conteo/${l.id}`} method="PATCH" fixed={{ action: 'resolver' }} icon="check" size="sm"
                    fields={[
                      { name: 'decision', label: 'Decisión', type: 'select', required: true, full: true, options: [
                        { value: 'JUSTIFICADA', label: 'Justificada — no ajustar el stock' },
                        { value: 'AJUSTE_AUTORIZADO', label: `Autorizar ajuste de ${l.difference > 0 ? '+' : ''}${l.difference} u.` },
                      ] },
                      { name: 'note', label: 'Justificación', type: 'textarea', required: true, full: true },
                    ]}
                    submitLabel="Confirmar decisión" />
                )}
                {!(canCount && l.status === 'PENDIENTE_INVESTIGACION') && !(canApprove && open) && (
                  <span className="text-xs text-muted-foreground">{open ? 'Sin acción para su rol' : 'Cerrada'}</span>
                )}
              </div>,
            ],
          }
        })}
      />
    </div>
  )
}
