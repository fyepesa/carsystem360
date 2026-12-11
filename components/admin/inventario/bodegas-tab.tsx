import { prisma } from '@/lib/db'
import { formatCOP, formatInt } from '@/lib/format'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, Pill } from '@/components/admin/module-ui'

/** Pestaña Bodegas: sedes, unidades y valor a costo promedio. Gerencia/Administrador crean y editan. */
export async function BodegasTab({ canManage }: { canManage: boolean }) {
  const [warehouses, totals] = await Promise.all([
    prisma.warehouse.findMany({ orderBy: [{ isMain: 'desc' }, { active: 'desc' }, { name: 'asc' }] }),
    prisma.$queryRawUnsafe<{ id: string; u: number; r: number; v: number; n: number }[]>(`
      SELECT ws."warehouseId" AS id, coalesce(sum(ws."onHand"), 0)::int AS u, coalesce(sum(ws.reserved), 0)::int AS r,
             coalesce(sum(ws."onHand" * coalesce(p.cost, 0)), 0)::float8 AS v, count(*) FILTER (WHERE ws."onHand" > 0)::int AS n
      FROM "WarehouseStock" ws JOIN "Product" p ON p.id = ws."productId" AND p."deletedAt" IS NULL
      GROUP BY ws."warehouseId"`),
  ])
  const byId = new Map(totals.map((t) => [t.id, t]))
  const yesNo = [{ value: 'si', label: 'Sí' }, { value: 'no', label: 'No' }]
  return (
    <div className="space-y-4">
      {canManage && (
        <div className="flex justify-end">
          <ActionDialog label="Nueva bodega" title="Nueva bodega" description="La bodega empieza vacía. Ingrese mercancía recibiendo una orden de compra en ella o con un traslado." endpoint="/api/inventario/bodegas" submitLabel="Crear bodega"
            fields={[
              { name: 'code', label: 'Código', required: true, placeholder: 'BOD-NORTE', hint: 'Letras, números o guiones.' },
              { name: 'name', label: 'Nombre', required: true, placeholder: 'Bodega norte' },
              { name: 'address', label: 'Dirección', full: true },
              { name: 'city', label: 'Ciudad' },
              { name: 'notes', label: 'Notas', type: 'textarea' },
            ]} />
        </div>
      )}
      <DataTable
        title={`Bodegas (${warehouses.length})`}
        subtitle="La bodega principal recibe por defecto pedidos, compras y saldos iniciales. Valor = existencias × costo promedio ponderado."
        columns={['Bodega', 'Ubicación', 'Productos con stock', 'Unidades', 'Reservadas', 'Valor a costo promedio', 'Estado', 'Acción']}
        minWidth={980}
        rows={warehouses.map((w) => {
          const t = byId.get(w.id)
          return {
            key: w.id,
            cells: [
              <div key="n"><p className="font-medium">{w.name}</p><p className="font-mono text-xs text-muted-foreground">{w.code}</p></div>,
              <span key="u" className="text-xs">{[w.address, w.city].filter(Boolean).join(' · ') || 'No registrada'}</span>,
              formatInt(t?.n ?? 0),
              formatInt(t?.u ?? 0),
              formatInt(t?.r ?? 0),
              <span key="v" className="whitespace-nowrap font-semibold">{formatCOP(t?.v ?? 0)}</span>,
              <div key="e" className="flex flex-wrap gap-1">{w.isMain && <Pill tone="navy">Principal</Pill>}<Pill tone={w.active ? 'turquoise' : 'muted'}>{w.active ? 'Activa' : 'Inactiva'}</Pill></div>,
              canManage ? (
                <ActionDialog key="a" label="Editar" title={`Editar ${w.name}`} endpoint={`/api/inventario/bodegas/${w.id}`} method="PATCH" variant="outline" size="sm" icon="check" submitLabel="Guardar"
                  description="Para desactivar una bodega debe quedar sin existencias ni reservas."
                  fields={[
                    { name: 'name', label: 'Nombre', required: true, defaultValue: w.name },
                    { name: 'city', label: 'Ciudad', defaultValue: w.city ?? '' },
                    { name: 'address', label: 'Dirección', full: true, defaultValue: w.address ?? '' },
                    { name: 'active', label: 'Activa', type: 'select', options: yesNo, defaultValue: w.active ? 'si' : 'no' },
                    { name: 'isMain', label: 'Bodega principal', type: 'select', options: yesNo, defaultValue: w.isMain ? 'si' : 'no' },
                    { name: 'notes', label: 'Notas', type: 'textarea', defaultValue: w.notes ?? '' },
                  ]} />
              ) : <span key="a" className="text-xs text-muted-foreground">—</span>,
            ],
          }
        })}
      />
    </div>
  )
}
