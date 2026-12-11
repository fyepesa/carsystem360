import { prisma } from '@/lib/db'
import { formatCOP, formatDate } from '@/lib/format'
import { toNumber } from '@/lib/contabilidad/asientos'
import { agingBucket, round2 } from '@/lib/contabilidad/reglas'
import { CONCEPTOS_COMPRA, CONCEPTO_LABELS } from '@/lib/contabilidad/impuestos'
import { PAYMENT_METHODS, opts } from '@/lib/catalogs'
import { ActionDialog, type ActionField } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill, type PillTone } from '@/components/admin/module-ui'
import { quickThirdPartyFields } from '@/components/admin/contabilidad/tercero-fields'

const STATUS: Record<string, { label: string; tone: PillTone }> = {
  PENDIENTE: { label: 'Pendiente', tone: 'orange' }, PARCIAL: { label: 'Abonada', tone: 'electric' }, PAGADA: { label: 'Pagada', tone: 'turquoise' }, ANULADA: { label: 'Anulada', tone: 'muted' },
}
const BUCKETS = ['Por vencer', '1-30', '31-60', '61-90', 'Más de 90'] as const

function invoiceFields(hasThirdParty: boolean, supplierName: string, extra: ActionField[] = []): ActionField[] {
  return [
    ...extra,
    { name: 'supplierNumber', label: 'N.º de factura del proveedor', required: true },
    { name: 'issueDate', label: 'Fecha de la factura', type: 'date', required: true },
    { name: 'dueDate', label: 'Vencimiento', type: 'date', hint: 'Si lo deja vacío se usa el plazo por defecto.' },
    { name: 'concept', label: 'Concepto', type: 'select', required: true, defaultValue: 'INVENTARIO', options: CONCEPTOS_COMPRA.map((c) => ({ value: c, label: CONCEPTO_LABELS[c] })) },
    { name: 'vatRate', label: 'IVA (%)', type: 'number', defaultValue: '19', required: true },
    { name: 'expenseAccount', label: 'Cuenta de gasto (opcional)', placeholder: 'p. ej. 5135' },
    ...(hasThirdParty ? [] : quickThirdPartyFields(supplierName)),
    { name: 'notes', label: 'Notas', type: 'textarea' },
  ]
}

/** Cuentas por pagar: recepciones por facturar, facturas de proveedores con su liquidación, pagos y antigüedad. */
export async function CxpTab(props: Parameters<typeof renderCxpTab>[0]) {
  return renderCxpTab(props).catch((e: unknown) => {
    console.error('No se pudieron cargar las cuentas por pagar', e)
    return <LoadError what="las cuentas por pagar" />
  })
}

async function renderCxpTab({ canManage }: { canManage: boolean }) {
  const [toInvoice, invoices, suppliers] = await Promise.all([
    prisma.purchaseOrder.findMany({
      where: { status: 'RECIBIDA', purchaseInvoices: { none: { status: { not: 'ANULADA' } } } },
      orderBy: { receivedAt: 'desc' },
      take: 50,
      select: { id: true, number: true, receivedAt: true, supplierId: true, supplier: { select: { name: true, thirdParty: { select: { id: true } } } }, items: { select: { quantityReceived: true, unitCost: true } } },
    }),
    prisma.purchaseInvoice.findMany({ orderBy: { issueDate: 'desc' }, take: 200, include: { supplier: { select: { name: true } }, purchaseOrder: { select: { number: true } } } }),
    canManage ? prisma.supplier.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, thirdParty: { select: { id: true } } } }) : Promise.resolve([]),
  ])
  const now = new Date()
  const open = invoices.filter((i) => ['PENDIENTE', 'PARCIAL'].includes(i.status))
  const aging = Object.fromEntries(BUCKETS.map((b) => [b, 0])) as Record<(typeof BUCKETS)[number], number>
  for (const i of open) aging[agingBucket(i.dueDate ?? i.issueDate, now)] += toNumber(i.total) - toNumber(i.paidAmount)
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-5">
        {BUCKETS.map((b) => <div key={b} className="surface-card p-4"><p className="text-xs text-muted-foreground">{b === 'Por vencer' ? b : `Vencido ${b} días`}</p><p className={`text-lg font-semibold ${b !== 'Por vencer' && aging[b] > 0 ? 'text-destructive' : ''}`}>{formatCOP(round2(aging[b]))}</p></div>)}
      </div>
      <p className="text-sm text-muted-foreground">
        Al registrar la factura del proveedor el sistema liquida el IVA descontable y las retenciones (según el tercero, la empresa y las tarifas de Contabilidad › Impuestos) y genera el comprobante.
        Cada pago genera un comprobante de egreso.
      </p>
      {canManage && suppliers.length > 0 && (
        <ActionDialog label="Factura de proveedor sin orden" title="Registrar factura de proveedor" description="Para servicios, gastos o compras que no pasaron por una orden de compra." endpoint="/api/cxp" fields={invoiceFields(true, '', [
          { name: 'supplierId', label: 'Proveedor', type: 'select', required: true, options: suppliers.map((s) => ({ value: s.id, label: `${s.name}${s.thirdParty ? '' : ' (sin NIT: complételo abajo)'}` })), full: true },
          { name: 'subtotal', label: 'Subtotal antes de IVA', type: 'number', required: true },
          ...quickThirdPartyFields(),
        ])} />
      )}
      <DataTable title={`Recepciones por facturar (${toInvoice.length})`} subtitle="Órdenes recibidas sin factura del proveedor registrada." columns={['Orden', 'Proveedor', 'Recibida', 'Valor recibido', ...(canManage ? ['Acción'] : [])]} minWidth={760} empty="No hay recepciones pendientes de factura."
        rows={toInvoice.map((po) => {
          const value = round2(po.items.reduce((s, i) => s + i.quantityReceived * toNumber(i.unitCost), 0))
          return { key: po.id, cells: [
            <span key="n" className="font-mono text-xs font-semibold">{po.number}</span>, <span key="s" className="text-xs">{po.supplier.name}</span>,
            <span key="r" className="text-xs">{formatDate(po.receivedAt)}</span>, <span key="v" className="text-xs font-semibold">{formatCOP(value)}</span>,
            ...(canManage ? [<ActionDialog key="a" label="Registrar factura" title={`Factura de ${po.supplier.name} · ${po.number}`} description={`Subtotal recibido: ${formatCOP(value)}. Cámbielo solo si la factura difiere.`} endpoint="/api/cxp" fixed={{ supplierId: po.supplierId, purchaseOrderId: po.id }} icon="clipboard" variant="outline" size="sm"
              fields={invoiceFields(Boolean(po.supplier.thirdParty), po.supplier.name, [{ name: 'subtotal', label: 'Subtotal antes de IVA', type: 'number', defaultValue: String(value) }])} />] : []),
          ] }
        })} />
      <DataTable title={`Facturas de proveedores (${invoices.length})`} columns={['Factura', 'Proveedor', 'Fechas', 'Liquidación', 'Saldo', 'Estado', ...(canManage ? ['Acciones'] : [])]} minWidth={1100} empty="Aún no hay cuentas por pagar."
        rows={invoices.map((i) => {
          const st = STATUS[i.status] ?? { label: i.status, tone: 'muted' as PillTone }
          const balance = round2(toNumber(i.total) - toNumber(i.paidAmount))
          const overdue = ['PENDIENTE', 'PARCIAL'].includes(i.status) && i.dueDate && i.dueDate < now
          return { key: i.id, cells: [
            <div key="n" className="text-xs"><p className="font-mono font-semibold">{i.supplierNumber}</p><p className="text-muted-foreground">{CONCEPTO_LABELS[i.concept as keyof typeof CONCEPTO_LABELS] ?? i.concept}{i.purchaseOrder ? ` · ${i.purchaseOrder.number}` : ''}</p></div>,
            <span key="p" className="text-xs">{i.supplier.name}</span>,
            <span key="f" className="whitespace-nowrap text-xs">{formatDate(i.issueDate)}<span className={`block ${overdue ? 'text-destructive' : 'text-muted-foreground'}`}>Vence {formatDate(i.dueDate)}</span></span>,
            <div key="l" className="text-xs"><p>Subtotal {formatCOP(toNumber(i.subtotal))} · IVA {formatCOP(toNumber(i.vat))}</p><p className="text-muted-foreground">ReteFuente {formatCOP(toNumber(i.retefuente))} · ReteIVA {formatCOP(toNumber(i.reteiva))} · ReteICA {formatCOP(toNumber(i.reteica))}</p><p className="font-semibold">A pagar {formatCOP(toNumber(i.total))}</p></div>,
            <span key="b" className="text-xs font-semibold">{formatCOP(balance)}</span>,
            <Pill key="s" tone={st.tone}>{st.label}</Pill>,
            ...(canManage ? [<div key="a" className="flex flex-wrap gap-2">
              {['PENDIENTE', 'PARCIAL'].includes(i.status) && <ActionDialog label="Pagar" title={`Pago de la factura ${i.supplierNumber}`} description={`Saldo: ${formatCOP(balance)}.`} endpoint={`/api/cxp/${i.id}/pagos`} icon="clipboard" variant="outline" size="sm" submitLabel="Registrar pago" fields={[
                { name: 'amount', label: 'Valor', type: 'number', required: true, defaultValue: String(balance) },
                { name: 'method', label: 'Medio de pago', type: 'select', required: true, defaultValue: 'Transferencia', options: opts(PAYMENT_METHODS) },
                { name: 'date', label: 'Fecha', type: 'date' }, { name: 'reference', label: 'Referencia' },
              ]} />}
              {i.status === 'PENDIENTE' && toNumber(i.paidAmount) === 0 && <ActionDialog label="Anular" title={`Anular ${i.supplierNumber}`} description="Se registra el comprobante contrario. Solo para facturas sin pagos." endpoint={`/api/cxp/${i.id}/anular`} icon="power" variant="outline" size="sm" submitLabel="Anular" fields={[{ name: 'reason', label: 'Motivo', type: 'textarea', required: true }]} />}
            </div>] : []),
          ] }
        })} />
    </div>
  )
}
