import type { Metadata } from 'next'
import Link from 'next/link'
import { requireStaff } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { hasPermission } from '@/lib/rbac'
import { formatCOP, formatDate, formatInt } from '@/lib/format'
import { ActionDialog } from '@/components/admin/action-dialog'
import { LineItemsDialog } from '@/components/admin/line-items-dialog'
import { DataTable, LoadError, ModuleHeader, Pill, RoleActions } from '@/components/admin/module-ui'
import type { PillTone } from '@/components/admin/module-ui'
import { ReordenTab } from '@/components/admin/compras/reorden-tab'
import { CxpTab } from '@/components/admin/compras/cxp-tab'
import { countReorder } from '@/lib/reorden'
import { listWarehouses, warehouseOptions } from '@/lib/bodegas'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Proveedores y Compras' }

const STATUS: Record<string, { label: string; tone: PillTone }> = {
  BORRADOR: { label: 'Borrador', tone: 'muted' },
  ENVIADA: { label: 'Enviada', tone: 'electric' },
  RECIBIDA: { label: 'Recibida', tone: 'turquoise' },
  CANCELADA: { label: 'Cancelada', tone: 'red' },
}

export default async function ComprasPage({ searchParams }: { searchParams: Promise<{ vista?: string }> }) {
  const user = await requireStaff('purchasing.view', '/admin/compras')
  const { vista } = await searchParams
  const canManage = hasPermission(user.role, 'purchasing.manage')
  const canReceive = canManage || hasPermission(user.role, 'inventory.move')
  const canPayables = hasPermission(user.role, 'payables.manage')
  const seePayables = canPayables || hasPermission(user.role, 'accounting.view')
  const tab = vista === 'reorden' ? 'reorden' : vista === 'cxp' && seePayables ? 'cxp' : 'ordenes'

  let orders: Awaited<ReturnType<typeof loadOrders>> = []
  let suppliers: Awaited<ReturnType<typeof loadSuppliers>> = []
  let productList: { id: string; sku: string; name: string; price: number; cost?: number }[] = []
  let failed = false
  let reorderCount = 0
  let whOpts: { value: string; label: string }[] = []
  let mainWh: string | undefined

  async function loadOrders() {
    return prisma.purchaseOrder.findMany({
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: {
        id: true, number: true, status: true, total: true, notes: true, createdAt: true, receivedAt: true, warehouseId: true, warehouse: { select: { name: true } },
        supplier: { select: { name: true } }, items: { select: { quantity: true, quantityReceived: true } },
      },
    })
  }
  async function loadSuppliers() {
    return prisma.supplier.findMany({
      orderBy: { name: 'asc' },
      select: { id: true, name: true, taxId: true, contactName: true, phone: true, email: true, leadTimeDays: true, active: true, _count: { select: { products: true, purchaseOrders: true } } },
    })
  }
  try {
    const [o, s, rc, prods, whs] = await Promise.all([
      loadOrders(),
      loadSuppliers(),
      countReorder().catch(() => 0),
      prisma.product.findMany({ where: { deletedAt: null, active: true }, orderBy: { name: 'asc' }, select: { id: true, sku: true, name: true, price: true, cost: true } }),
      listWarehouses(),
    ])
    whOpts = warehouseOptions(whs)
    mainWh = whs.find((w) => w.isMain)?.id
    orders = o
    reorderCount = rc
    suppliers = s
    productList = prods.map((p) => ({ id: p.id, sku: p.sku, name: p.name, price: Number(p.price), cost: p.cost != null ? Number(p.cost) : undefined }))
  } catch (e) {
    console.error('No se pudo cargar compras', e)
    failed = true
  }

  const supplierOpts = suppliers.filter((s) => s.active).map((s) => ({ value: s.id, label: s.name }))
  const openOrders = orders.filter((o) => ['BORRADOR', 'ENVIADA'].includes(o.status))
  const tabs = [
    { id: 'ordenes', label: 'Órdenes y proveedores' },
    { id: 'reorden', label: `Reorden${reorderCount ? ` (${reorderCount})` : ''}` },
    ...(seePayables ? [{ id: 'cxp', label: 'Cuentas por pagar' }] : []),
  ]

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <ModuleHeader
        icon="Building"
        title="Proveedores y Compras"
        description={`Proveedores y órdenes de compra. Al recibir una orden, la mercancía ingresa a la bodega elegida y actualiza el costo promedio ponderado. ${openOrders.length} orden(es) por recibir.`}
        actions={
          canManage ? (
            <div className="flex flex-wrap gap-2">
              <ActionDialog label="Nuevo proveedor" title="Nuevo proveedor" endpoint="/api/catalogo/proveedores" variant="outline" submitLabel="Crear proveedor"
                fields={[
                  { name: 'name', label: 'Razón social', required: true, full: true },
                  { name: 'taxId', label: 'NIT' },
                  { name: 'contactName', label: 'Contacto' },
                  { name: 'phone', label: 'Teléfono', type: 'tel' },
                  { name: 'email', label: 'Correo', type: 'email' },
                  { name: 'leadTimeDays', label: 'Días de entrega', type: 'number', min: 0 },
                ]} />
              {supplierOpts.length > 0 && (
                <LineItemsDialog
                  label="Nueva orden de compra"
                  title="Nueva orden de compra"
                  description="Los costos se sugieren desde el catálogo; puede ajustarlos. El número se asigna automáticamente."
                  endpoint="/api/compras/ordenes"
                  products={productList}
                  priceKind="cost"
                  headerFields={[
                    { name: 'supplierId', label: 'Proveedor', type: 'select', required: true, options: supplierOpts },
                    ...(whOpts.length > 1 ? [{ name: 'warehouseId', label: 'Bodega de destino', type: 'select' as const, options: whOpts, placeholder: 'Bodega principal' }] : []),
                    { name: 'notes', label: 'Notas', type: 'textarea' },
                  ]}
                  submitLabel="Crear orden"
                />
              )}
            </div>
          ) : undefined
        }
      />
      <RoleActions items={[
        { label: 'Consultar', allowed: true },
        { label: 'Crear proveedores y órdenes', allowed: canManage },
        { label: 'Recibir mercancía', allowed: canReceive },
        { label: 'Cancelar órdenes', allowed: canManage },
      ]} />
      <nav aria-label="Vistas" className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <Link
            key={t.id}
            href={t.id === tabs[0].id ? '/admin/compras' : `/admin/compras?vista=${t.id}`}
            aria-current={tab === t.id ? 'page' : undefined}
            className={`rounded-full border px-4 py-1.5 text-sm font-medium transition ${tab === t.id ? 'border-transparent bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {tab === 'cxp' ? (
        <CxpTab canManage={canPayables} />
      ) : tab === 'reorden' && !failed ? (
        <ReordenTab canManage={canManage} products={productList} />
      ) : failed ? (
        <LoadError what="compras" />
      ) : (
        <>
          <DataTable
            title={`Órdenes de compra (${orders.length})`}
            columns={['Número', 'Fecha', 'Proveedor', 'Unidades', 'Estado', 'Total', 'Acciones']}
            minWidth={960}
            empty="Aún no hay órdenes de compra registradas."
            rows={orders.map((o) => {
              const st = STATUS[o.status] ?? { label: o.status, tone: 'muted' as PillTone }
              const qty = o.items.reduce((s, i) => s + i.quantity, 0)
              const rec = o.items.reduce((s, i) => s + i.quantityReceived, 0)
              const open = ['BORRADOR', 'ENVIADA'].includes(o.status)
              return {
                key: o.id,
                cells: [
                  <div key="n"><span className="font-mono text-xs font-semibold">{o.number}</span><p className="text-xs text-muted-foreground">{o.items.length} línea(s)</p></div>,
                  <div key="d" className="whitespace-nowrap text-xs">{formatDate(o.createdAt)}{o.receivedAt && <p className="text-muted-foreground">Recibida {formatDate(o.receivedAt)}</p>}{whOpts.length > 1 && o.warehouse && <p className="text-muted-foreground">{o.warehouse.name}</p>}</div>,
                  <span key="s" className="text-xs">{o.supplier.name}</span>,
                  <span key="u" className="text-xs">{formatInt(rec)} / {formatInt(qty)}</span>,
                  <Pill key="st" tone={st.tone}>{st.label}</Pill>,
                  <span key="t" className="whitespace-nowrap text-xs font-semibold">{formatCOP(Number(o.total))}</span>,
                  <div key="a" className="flex flex-wrap gap-2">
                    {open && canReceive && (
                      <ActionDialog label="Recibir" title={`Recibir ${o.number}`} description={`Ingresarán ${formatInt(qty - rec)} unidad(es) como ENTRADA y se recalculará el costo promedio ponderado de cada producto con el costo de la orden.`} endpoint={`/api/compras/ordenes/${o.id}/recibir`} icon="package" variant="outline" size="sm" submitLabel="Confirmar recepción"
                        fields={whOpts.length > 1 ? [{ name: 'warehouseId', label: 'Bodega que recibe', type: 'select', required: true, options: whOpts, defaultValue: o.warehouseId ?? mainWh, full: true }] : []} />
                    )}
                    {open && canManage && (
                      <ActionDialog label="Cancelar" title={`Cancelar ${o.number}`} endpoint={`/api/compras/ordenes/${o.id}/cancelar`} icon="power" variant="outline" size="sm" submitLabel="Cancelar orden"
                        fields={[{ name: 'reason', label: 'Motivo', type: 'textarea', required: true }]} />
                    )}
                  </div>,
                ],
              }
            })}
          />
          <DataTable
            title={`Proveedores (${suppliers.length})`}
            columns={['Proveedor', 'NIT', 'Contacto', 'Días entrega', 'Productos', 'Órdenes', 'Estado']}
            minWidth={880}
            empty="No hay proveedores registrados."
            rows={suppliers.map((s) => ({
              key: s.id,
              cells: [
                <span key="n" className="text-sm font-medium">{s.name}</span>,
                <span key="t" className="text-xs">{s.taxId ?? 'No registrado'}</span>,
                <div key="c" className="text-xs">{s.contactName ?? 'No registrado'}{(s.phone || s.email) && <p className="text-muted-foreground"><span suppressHydrationWarning>{[s.phone, s.email].filter(Boolean).join(' · ')}</span></p>}</div>,
                <span key="l" className="text-xs">{s.leadTimeDays != null ? `${s.leadTimeDays} días` : 'No registrado'}</span>,
                <span key="p" className="text-xs">{formatInt(s._count.products)}</span>,
                <span key="o" className="text-xs">{formatInt(s._count.purchaseOrders)}</span>,
                <Pill key="a" tone={s.active ? 'turquoise' : 'muted'}>{s.active ? 'Activo' : 'Inactivo'}</Pill>,
              ],
            }))}
          />
        </>
      )}
    </div>
  )
}
