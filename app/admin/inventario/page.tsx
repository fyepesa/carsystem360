import type { Metadata } from 'next'
import Link from 'next/link'
import { requireStaff } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { hasPermission } from '@/lib/rbac'
import { formatCOP, formatInt } from '@/lib/format'
import { MANUAL_MOVEMENTS } from '@/lib/catalogs'
import { listWarehouses, warehouseOptions, type WarehouseOption } from '@/lib/bodegas'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, ModuleHeader, Pill, RoleActions } from '@/components/admin/module-ui'
import { BodegasTab } from '@/components/admin/inventario/bodegas-tab'
import { TrasladosTab } from '@/components/admin/inventario/traslados-tab'
import { ConteosTab } from '@/components/admin/inventario/conteos-tab'
import { KardexTab } from '@/components/admin/inventario/kardex-tab'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Inventario' }

type SP = { vista?: string; bodega?: string; producto?: string }
const TABS = [
  { id: 'existencias', label: 'Existencias' },
  { id: 'bodegas', label: 'Bodegas' },
  { id: 'traslados', label: 'Traslados' },
  { id: 'conteos', label: 'Conteos' },
  { id: 'kardex', label: 'Kardex' },
] as const
type Tab = (typeof TABS)[number]['id']

async function loadProducts() {
  return prisma.product.findMany({
    where: { deletedAt: null },
    orderBy: { sku: 'asc' },
    select: {
      id: true, sku: true, name: true, stockOnHand: true, stockReserved: true, minStock: true, cost: true, price: true, active: true,
      warehouseStocks: { select: { warehouseId: true, onHand: true, reserved: true } },
    },
  })
}

/** Existencias de un producto en una bodega. Sin filas por bodega (anterior a multibodega) = todo en la principal. */
function stockIn(p: Awaited<ReturnType<typeof loadProducts>>[number], warehouseId: string, mainId?: string) {
  if (p.warehouseStocks.length === 0) return warehouseId === mainId ? { onHand: p.stockOnHand, reserved: p.stockReserved } : { onHand: 0, reserved: 0 }
  const s = p.warehouseStocks.find((w) => w.warehouseId === warehouseId)
  return { onHand: s?.onHand ?? 0, reserved: s?.reserved ?? 0 }
}

export default async function InventarioPage({ searchParams }: { searchParams: Promise<SP> }) {
  const user = await requireStaff('inventory.view', '/admin/inventario')
  const sp = await searchParams
  const tab: Tab = TABS.some((t) => t.id === sp.vista) ? (sp.vista as Tab) : 'existencias'
  const canMove = hasPermission(user.role, 'inventory.move')
  const canCount = hasPermission(user.role, 'inventory.count')
  const canApprove = hasPermission(user.role, 'inventory.adjust_approve')

  let products: Awaited<ReturnType<typeof loadProducts>> = []
  let warehouses: WarehouseOption[] = []
  let failed = false
  try {
    ;[products, warehouses] = await Promise.all([loadProducts(), listWarehouses(true)])
  } catch (e) {
    console.error('No se pudo cargar inventario', e)
    failed = true
  }
  const active = warehouses.filter((w) => w.active)
  const main = warehouses.find((w) => w.isMain)
  const selected = warehouses.find((w) => w.id === sp.bodega)
  const lineProducts = products.filter((p) => p.active).map((p) => ({ id: p.id, sku: p.sku, name: p.name, price: Number(p.price) }))
  const productOptions = products.filter((p) => p.active).map((p) => ({ value: p.id, label: `${p.sku} · ${p.name} (stock total ${p.stockOnHand})` }))
  const whOpts = warehouseOptions(warehouses)
  const href = (t: Tab, extra: Record<string, string | undefined> = {}) => {
    const q = new URLSearchParams()
    if (t !== 'existencias') q.set('vista', t)
    for (const [k, v] of Object.entries(extra)) if (v) q.set(k, v)
    const s = q.toString()
    return s ? `/admin/inventario?${s}` : '/admin/inventario'
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <ModuleHeader
        icon="Warehouse"
        title="Inventario"
        description={`Existencias por bodega, traslados, conteos físicos y kardex valorizado a costo promedio ponderado. ${active.length} bodega(s) activa(s). El stock nunca se ajusta automáticamente.`}
        actions={
          canMove && productOptions.length > 0 ? (
            <ActionDialog
              label="Registrar movimiento"
              title="Registrar movimiento de inventario"
              description="Las salidas no pueden dejar la bodega en negativo ni por debajo de lo reservado. Una entrada con costo recalcula el costo promedio; sin costo entra al promedio vigente. Los ajustes solo se hacen desde una diferencia de conteo autorizada."
              endpoint="/api/inventario/movimientos"
              icon="package"
              fields={[
                { name: 'productId', label: 'Producto', type: 'select', required: true, options: productOptions, full: true },
                { name: 'warehouseId', label: 'Bodega', type: 'select', required: true, options: whOpts, defaultValue: selected?.id ?? main?.id },
                { name: 'type', label: 'Tipo de movimiento', type: 'select', required: true, options: [...MANUAL_MOVEMENTS] },
                { name: 'quantity', label: 'Cantidad (unidades)', type: 'number', required: true, min: 1 },
                { name: 'unitCost', label: 'Costo unitario (solo entradas)', type: 'number', min: 0, hint: 'Opcional. Sin IVA.' },
                { name: 'reason', label: 'Motivo', required: true, full: true, placeholder: 'Ej.: Recepción de compra al proveedor' },
                { name: 'documentRef', label: 'Documento de soporte', placeholder: 'Ej.: factura o remisión', full: true },
              ]}
              submitLabel="Registrar movimiento"
            />
          ) : undefined
        }
      />
      <RoleActions
        items={[
          { label: 'Consultar existencias', allowed: true },
          { label: 'Registrar entradas, salidas y traslados', allowed: canMove },
          { label: 'Registrar conteos e investigar diferencias', allowed: canCount },
          { label: 'Autorizar ajustes y administrar bodegas', allowed: canApprove },
        ]}
      />
      <nav aria-label="Vistas" className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={href(t.id)}
            aria-current={tab === t.id ? 'page' : undefined}
            className={`rounded-full border px-4 py-1.5 text-sm font-medium transition ${tab === t.id ? 'border-transparent bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {failed ? (
        <LoadError what="el inventario" />
      ) : tab === 'bodegas' ? (
        <BodegasTab canManage={canApprove} />
      ) : tab === 'traslados' ? (
        <TrasladosTab canMove={canMove} warehouses={warehouses} products={lineProducts} />
      ) : tab === 'conteos' ? (
        <ConteosTab canCount={canCount} canApprove={canApprove} warehouses={warehouses} products={lineProducts} warehouseId={selected?.id} />
      ) : tab === 'kardex' ? (
        <KardexTab warehouses={warehouses} warehouseId={selected?.id} productId={products.some((p) => p.id === sp.producto) ? sp.producto : undefined} products={products} />
      ) : (
        <>
          {active.length > 1 && (
            <nav aria-label="Bodega" className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-xs font-medium text-muted-foreground">Bodega:</span>
              <Link href={href('existencias')} aria-current={!selected ? 'page' : undefined} className={`rounded-full border px-3 py-1 text-xs font-medium ${!selected ? 'border-transparent bg-navy text-white dark:bg-electric' : 'bg-background hover:bg-muted'}`}>Todas</Link>
              {active.map((w) => (
                <Link key={w.id} href={href('existencias', { bodega: w.id })} aria-current={selected?.id === w.id ? 'page' : undefined} className={`rounded-full border px-3 py-1 text-xs font-medium ${selected?.id === w.id ? 'border-transparent bg-navy text-white dark:bg-electric' : 'bg-background hover:bg-muted'}`}>{w.name}</Link>
              ))}
            </nav>
          )}
          <DataTable
            title={`Existencias ${selected ? `en ${selected.name}` : 'de todas las bodegas'} (${products.length} productos)`}
            subtitle={`Disponible = stock − reservado. Valor = stock × costo promedio ponderado.${selected ? '' : ' La columna Por bodega muestra stock/reservado de cada sede.'}`}
            columns={['SKU', 'Producto', 'Stock', 'Reservado', 'Disponible', 'Costo promedio', 'Valor', ...(selected || active.length < 2 ? [] : ['Por bodega']), 'Mínimo', 'Estado']}
            minWidth={selected || active.length < 2 ? 980 : 1180}
            rows={products.map((p) => {
              const s = selected ? stockIn(p, selected.id, main?.id) : { onHand: p.stockOnHand, reserved: p.stockReserved }
              const available = s.onHand - s.reserved
              const low = p.stockOnHand <= p.minStock
              const cost = p.cost == null ? null : Number(p.cost)
              return {
                key: p.id,
                cells: [
                  <span key="s" className="font-mono text-xs font-semibold">{p.sku}</span>,
                  <span key="n" className="font-medium">{p.name}</span>,
                  formatInt(s.onHand),
                  formatInt(s.reserved),
                  <span key="a" className="font-semibold">{formatInt(available)}</span>,
                  <span key="c" className="whitespace-nowrap text-xs">{cost == null ? 'Sin costo' : formatCOP(cost)}</span>,
                  <span key="v" className="whitespace-nowrap text-xs">{cost == null ? '—' : formatCOP(cost * s.onHand)}</span>,
                  ...(selected || active.length < 2
                    ? []
                    : [
                        <div key="pb" className="flex flex-wrap gap-1">
                          {active.map((w) => {
                            const x = stockIn(p, w.id, main?.id)
                            return x.onHand || x.reserved ? <Pill key={w.id} tone="muted">{w.name}: {x.onHand}{x.reserved ? ` / ${x.reserved} res.` : ''}</Pill> : null
                          })}
                        </div>,
                      ]),
                  formatInt(p.minStock),
                  <Pill key="e" tone={low ? 'orange' : 'turquoise'}>{low ? 'En o bajo mínimo' : 'Normal'}</Pill>,
                ],
              }
            })}
          />
        </>
      )}
    </div>
  )
}
