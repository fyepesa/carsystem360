import type { Metadata } from 'next'
import Link from 'next/link'
import { Printer } from 'lucide-react'
import { requireStaff } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { can } from '@/lib/rbac'
import { formatCOP, formatDate } from '@/lib/format'
import { customerOptions, isAdvisorScoped, orderScope } from '@/lib/scope'
import { ORDER_FILTERS, orderFilter } from '@/lib/filtros'
import { ORDER_STATUS_OPTIONS, PAYMENT_METHODS, QUOTATION_CHANNELS, opts } from '@/lib/catalogs'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DetailDialog } from '@/components/admin/detail-dialog'
import { FilterBar } from '@/components/admin/filter-bar'
import { LineItemsDialog } from '@/components/admin/line-items-dialog'
import { listWarehouses, warehouseOptions } from '@/lib/bodegas'
import { DataTable, LoadError, ModuleHeader, Pill, RoleActions } from '@/components/admin/module-ui'
import type { PillTone } from '@/components/admin/module-ui'
import { CarteraTab } from '@/components/admin/pedidos/cartera-tab'
import { FacturasTab } from '@/components/admin/pedidos/facturas-tab'
import { FacturarDialog } from '@/components/admin/pedidos/facturar-dialog'
import { CanalesTab } from '@/components/admin/pedidos/canales-tab'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Ventas y pedidos' }

const STATUS: Record<string, { label: string; tone: PillTone }> = {
  PENDIENTE: { label: 'Pendiente', tone: 'muted' },
  CONFIRMADO: { label: 'Confirmado', tone: 'electric' },
  PREPARACION: { label: 'En preparación', tone: 'navy' },
  DESPACHADO: { label: 'Despachado', tone: 'orange' },
  ENTREGADO: { label: 'Entregado', tone: 'turquoise' },
  PARCIAL: { label: 'Parcial', tone: 'orange' },
  CANCELADO: { label: 'Cancelado', tone: 'red' },
  DEVUELTO: { label: 'Devuelto', tone: 'red' },
  HISTORICO: { label: 'Histórico', tone: 'muted' },
}

const PAY: Record<string, { label: string; tone: PillTone }> = {
  PAGADO: { label: 'Pagado', tone: 'turquoise' },
  PARCIAL: { label: 'Parcial', tone: 'orange' },
  PENDIENTE: { label: 'Pendiente', tone: 'muted' },
}

export default async function PedidosPage({ searchParams }: { searchParams: Promise<{ vista?: string; filtro?: string }> }) {
  const user = await requireStaff('orders.view', '/admin/pedidos')
  const canCreate = can(user, 'orders.manage')
  const canPay = can(user, 'payments.register')
  const canPrepare = can(user, 'orders.prepare')
  const canCancel = can(user, 'orders.cancel')
  const seeAll = can(user, 'orders.view_all')
  const scoped = isAdvisorScoped(user) && !seeAll
  const canCredit = can(user, 'credit.manage')
  // La cartera de toda la empresa la ven quienes cobran, administran el crédito o llevan la contabilidad (no Bodega ni Logística).
  const seeCredit = canCredit || (seeAll && (canPay || can(user, 'accounting.view')))
  // El saldo por cobrar no es tarea de Bodega ni de Logística.
  const { por_cobrar, ...opFilters } = ORDER_FILTERS
  const filters = canPay || seeCredit ? { ...opFilters, por_cobrar } : opFilters
  const canInvoice = can(user, 'invoicing.issue')
  const seeInvoices = canInvoice || can(user, 'accounting.view')
  const canChannels = can(user, 'channels.operate')
  const tabs = [
    { id: 'pedidos', label: 'Pedidos' },
    ...(seeInvoices ? [{ id: 'facturas', label: 'Facturas electrónicas' }] : []),
    ...(seeCredit ? [{ id: 'cartera', label: 'Cartera y crédito' }] : []),
    ...(canChannels ? [{ id: 'canales', label: 'Canales' }] : []),
  ]
  const { vista, filtro } = await searchParams
  const filter = orderFilter(filtro)
  const tab = tabs.find((t) => t.id === vista)?.id ?? 'pedidos'

  let rows: Awaited<ReturnType<typeof load>> = []
  let productList: { id: string; sku: string; name: string; price: number; stock: number }[] = []
  let customerOpts: { value: string; label: string }[] = []
  let whOpts: { value: string; label: string }[] = []
  let mainWh: string | undefined
  let failed = false

  async function load() {
    return prisma.order.findMany({
      where: { AND: [orderScope(user), filter ? ORDER_FILTERS[filter].where : {}] },
      orderBy: [{ date: 'desc' }, { number: 'desc' }],
      take: 300,
      select: {
        id: true, number: true, date: true, status: true, total: true, paidAmount: true, paymentStatus: true,
        isHistorical: true, channel: true, channelId: true, warehouseId: true, customer: { select: { code: true, name: true, thirdParty: { select: { id: true } } } },
        salesInvoices: { where: { kind: 'FACTURA', status: { notIn: ['ANULADA', 'RECHAZADA'] } }, select: { fullNumber: true, status: true }, take: 1 },
        quotation: { select: { number: true } }, _count: { select: { items: true } },
        items: { orderBy: { createdAt: 'asc' }, select: { id: true, description: true, quantity: true, quantityReturned: true, product: { select: { sku: true } } } },
      },
    })
  }
  try {
    const [r, prods, custs, whs] = await Promise.all([
      // La lista de pedidos solo se consulta en su pestaña; las otras pestañas cargan sus propios datos.
      tab === 'pedidos' ? load() : Promise.resolve([] as Awaited<ReturnType<typeof load>>),
      prisma.product.findMany({ where: { deletedAt: null, active: true }, orderBy: { name: 'asc' }, select: { id: true, sku: true, name: true, price: true, stockOnHand: true, stockReserved: true } }),
      customerOptions(user),
      listWarehouses(),
    ])
    whOpts = warehouseOptions(whs)
    mainWh = whs.find((w) => w.isMain)?.id
    rows = r
    productList = prods.map((p) => ({ id: p.id, sku: p.sku, name: p.name, price: Number(p.price), stock: p.stockOnHand - p.stockReserved }))
    customerOpts = custs
  } catch (e) {
    console.error('No se pudieron cargar los pedidos', e)
    failed = true
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <ModuleHeader
        icon="ShoppingCart"
        title="Ventas y pedidos"
        description={scoped ? 'Sus pedidos. Gestione el estado, los pagos y el despacho.' : 'Pedidos de la empresa. Gestione el estado, los pagos, el despacho y la cancelación.'}
        actions={
          canCreate ? (
            <LineItemsDialog
              label="Pedido directo"
              title="Nuevo pedido directo (venta de mostrador)"
              description="Se crea confirmado y reserva el stock de cada producto. El número se asigna automáticamente."
              endpoint="/api/pedidos"
              products={productList}
              checkStock
              headerFields={[
                { name: 'customerId', label: 'Cliente', type: 'select', options: [{ value: '', label: 'Sin cliente / mostrador' }, ...customerOpts] },
                { name: 'channel', label: 'Canal', type: 'select', options: opts(QUOTATION_CHANNELS) },
                ...(whOpts.length > 1 ? [{ name: 'warehouseId', label: 'Bodega que despacha', type: 'select' as const, options: whOpts, placeholder: 'Bodega principal' }] : []),
                { name: 'notes', label: 'Notas internas', type: 'textarea' },
              ]}
              submitLabel="Crear pedido"
            />
          ) : undefined
        }
      />
      <RoleActions items={[
        { label: 'Consultar', allowed: true },
        { label: 'Crear pedido directo', allowed: canCreate },
        { label: 'Registrar pago', allowed: canPay },
        { label: 'Preparar, despachar y recibir devoluciones', allowed: canPrepare },
        { label: 'Cancelar', allowed: canCancel },
        { label: 'Definir cupo de crédito', allowed: canCredit },
        { label: 'Facturar electrónicamente', allowed: canInvoice },
      ]} />
      <nav aria-label="Vistas" className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <Link
            key={t.id}
            href={t.id === tabs[0].id ? '/admin/pedidos' : `/admin/pedidos?vista=${t.id}`}
            aria-current={tab === t.id ? 'page' : undefined}
            className={`rounded-full border px-4 py-1.5 text-sm font-medium transition ${tab === t.id ? 'border-transparent bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {tab === 'pedidos' && <FilterBar base="/admin/pedidos" options={filters} active={filter} />}
      {tab === 'pedidos' && canPrepare && (
        <Link href="/admin/pedidos/alistamiento" className="inline-flex items-center gap-2 text-sm font-medium text-electric hover:underline">
          <Printer className="h-4 w-4" /> Imprimir la lista de alistamiento de los pedidos por despachar
        </Link>
      )}
      {tab === 'canales' ? (
        <CanalesTab canOperate={canChannels} canConfigure={can(user, 'channels.manage')} />
      ) : tab === 'cartera' ? (
        <CarteraTab canManage={canCredit} />
      ) : tab === 'facturas' ? (
        <FacturasTab canIssue={canInvoice} />
      ) : failed ? (
        <LoadError what="los pedidos" />
      ) : (
        <DataTable
          title={`${filter ? `Pedidos · ${ORDER_FILTERS[filter].label}` : 'Pedidos'} (${rows.length})`}
          columns={['Número', 'Fecha', 'Cliente', 'Estado', 'Pago', 'Total', 'Acciones']}
          minWidth={1040}
          empty={filter ? 'No hay pedidos con este filtro.' : 'No hay pedidos.'}
          rows={rows.map((o) => {
            const st = STATUS[o.status] ?? { label: o.status, tone: 'muted' as PillTone }
            const pay = PAY[o.paymentStatus] ?? { label: o.paymentStatus, tone: 'muted' as PillTone }
            const total = Number(o.total)
            const paid = Number(o.paidAmount)
            const balance = Math.max(0, total - paid)
            const locked = o.isHistorical
            const canDispatch = ['CONFIRMADO', 'PREPARACION'].includes(o.status)
            const returnable = ['DESPACHADO', 'ENTREGADO', 'PARCIAL'].includes(o.status) ? o.items.filter((i) => i.quantity > i.quantityReturned) : []
            const canKill = !['DESPACHADO', 'ENTREGADO', 'CANCELADO', 'DEVUELTO'].includes(o.status)
            return {
              key: o.id,
              cells: [
                <div key="n"><span className="font-mono text-xs font-semibold">{o.number}</span><p className="text-xs text-muted-foreground">{o._count.items} línea(s){o.quotation ? ` · Cot. ${o.quotation.number}` : o.isHistorical ? ' · histórico' : ''}{o.channelId && o.channel ? ` · ${o.channel}` : ''}</p></div>,
                <span key="d" className="whitespace-nowrap text-xs">{formatDate(o.date)}</span>,
                <span key="c" className="text-xs">{o.customer ? `${o.customer.code} · ${o.customer.name}` : 'Mostrador'}</span>,
                <Pill key="s" tone={st.tone}>{st.label}</Pill>,
                <div key="p" className="space-y-1"><Pill tone={pay.tone}>{pay.label}</Pill>{o.salesInvoices[0] && <p className="font-mono text-xs text-muted-foreground">Fact. {o.salesInvoices[0].fullNumber}</p>}{balance > 0 && !locked && <p className="text-xs text-muted-foreground">Saldo {formatCOP(balance)}</p>}</div>,
                <span key="t" className="whitespace-nowrap text-xs font-semibold">{formatCOP(total)}</span>,
                <div key="a" className="flex flex-wrap gap-2">
                  <DetailDialog title={`Pedido ${o.number}`} endpoint={`/api/pedidos/${o.id}`} />
                  {!locked && canPrepare && !canCreate && o.status === 'CONFIRMADO' && (
                    <ActionDialog label="Preparar" title={`Preparar ${o.number}`} description="El pedido pasa a «En preparación» para que ventas sepa que ya lo están alistando." endpoint={`/api/pedidos/${o.id}`} method="PATCH" icon="clipboard" variant="outline" size="sm" submitLabel="Iniciar preparación" fixed={{ status: 'PREPARACION' }} fields={[]} />
                  )}
                  {!locked && canInvoice && !o.salesInvoices[0] && ['CONFIRMADO', 'PREPARACION', 'DESPACHADO', 'ENTREGADO', 'PARCIAL'].includes(o.status) && (
                    <FacturarDialog orderId={o.id} number={o.number} customerName={o.customer?.name ?? null} hasThirdParty={!o.customer || Boolean(o.customer.thirdParty)} />
                  )}
                  {!locked && canPrepare && canDispatch && (
                    <ActionDialog label="Despachar" title={`Despachar ${o.number}`} description="Se descuenta el stock de la bodega y se consumen las reservas. Si despacha desde otra bodega, la reserva se libera en la original y la salida exige unidades disponibles en la elegida." endpoint={`/api/pedidos/${o.id}/despachar`} icon="truck" variant="outline" size="sm" submitLabel="Confirmar despacho"
                      fields={whOpts.length > 1 ? [{ name: 'warehouseId', label: 'Bodega de despacho', type: 'select', required: true, options: whOpts, defaultValue: o.warehouseId ?? mainWh, full: true }] : []} />
                  )}
                  {!locked && canPrepare && returnable.length > 0 && (
                    <ActionDialog label="Devolución" title={`Devolución de ${o.number}`} description="Indique lo que regresó a bodega. No cambia el valor del pedido ni la factura: ventas recibe un aviso para resolverlo." endpoint={`/api/pedidos/${o.id}/devolucion`} icon="package" variant="outline" size="sm" submitLabel="Registrar devolución"
                      quantities={returnable.map((i) => ({ id: i.id, label: `${i.product.sku} · ${i.description}`, detail: `Despachadas ${i.quantity}${i.quantityReturned ? ` · ya devueltas ${i.quantityReturned}` : ''}`, max: i.quantity - i.quantityReturned, seen: i.quantityReturned }))}
                      fields={[
                        { name: 'estado', label: 'Estado del producto', type: 'select', required: true, full: true, options: [{ value: 'BUENO', label: 'En buen estado: vuelve al stock' }, { value: 'AVERIADO', label: 'Averiado: no suma al stock' }] },
                        ...(whOpts.length > 1 ? [{ name: 'warehouseId', label: 'Bodega que recibe', type: 'select' as const, required: true, options: whOpts, defaultValue: o.warehouseId ?? mainWh, full: true }] : []),
                        { name: 'motivo', label: 'Motivo', type: 'textarea', required: true, placeholder: 'Ej.: referencia equivocada' },
                      ]} />
                  )}
                  {!locked && canPay && balance > 0 && o.status !== 'CANCELADO' && (
                    <ActionDialog label="Pago" title={`Registrar pago de ${o.number}`} description={`Saldo pendiente: ${formatCOP(balance)}.`} endpoint={`/api/pedidos/${o.id}/pagos`} icon="clipboard" variant="outline" size="sm" submitLabel="Registrar pago"
                      fields={[
                        { name: 'amount', label: 'Monto', type: 'number', required: true, placeholder: String(balance) },
                        { name: 'method', label: 'Medio de pago', type: 'select', required: true, options: opts(PAYMENT_METHODS) },
                        { name: 'reference', label: 'Referencia', placeholder: 'N.º de transacción (opcional)' },
                      ]} />
                  )}
                  {!locked && canCreate && ['PENDIENTE', 'CONFIRMADO', 'PREPARACION', 'DESPACHADO'].includes(o.status) && (
                    <ActionDialog label="Estado" title={`Cambiar estado de ${o.number}`} endpoint={`/api/pedidos/${o.id}`} method="PATCH" icon="check" variant="outline" size="sm" submitLabel="Guardar"
                      fields={[{ name: 'status', label: 'Nuevo estado', type: 'select', required: true, options: [...ORDER_STATUS_OPTIONS], defaultValue: o.status }, { name: 'note', label: 'Nota', type: 'textarea' }]} />
                  )}
                  {!locked && canCancel && canKill && (
                    <ActionDialog label="Cancelar" title={`Cancelar ${o.number}`} description="Se liberan las reservas de stock. Esta acción no se puede deshacer." endpoint={`/api/pedidos/${o.id}/cancelar`} icon="power" variant="outline" size="sm" submitLabel="Cancelar pedido"
                      fields={[{ name: 'reason', label: 'Motivo de la cancelación', type: 'textarea', required: true }]} />
                  )}
                </div>,
              ],
            }
          })}
        />
      )}
    </div>
  )
}
