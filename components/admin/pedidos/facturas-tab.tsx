import Link from 'next/link'
import { prisma } from '@/lib/db'
import { formatCOP, formatDate } from '@/lib/format'
import { toNumber } from '@/lib/contabilidad/asientos'
import { providerStatus } from '@/lib/integraciones/factura-electronica'
import { integrationEnv } from '@/lib/plataforma/tenancy'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill, type PillTone } from '@/components/admin/module-ui'
import { FacturarDialog } from '@/components/admin/pedidos/facturar-dialog'

const STATUS: Record<string, { label: string; tone: PillTone }> = {
  ACEPTADA: { label: 'Aceptada', tone: 'turquoise' }, PENDIENTE: { label: 'Pendiente de envío', tone: 'orange' }, RECHAZADA: { label: 'Rechazada', tone: 'red' },
  ERROR: { label: 'Error de envío', tone: 'red' }, ANULADA: { label: 'Anulada (nota crédito)', tone: 'muted' },
}

/** Facturas electrónicas y notas crédito de los pedidos, y pedidos listos para facturar. */
export async function FacturasTab(props: Parameters<typeof renderFacturasTab>[0]) {
  return renderFacturasTab(props).catch((e: unknown) => {
    console.error('No se pudieron cargar las facturas', e)
    return <LoadError what="las facturas" />
  })
}

async function renderFacturasTab({ canIssue }: { canIssue: boolean }) {
  const [docs, pending] = await Promise.all([
    prisma.salesInvoice.findMany({
      orderBy: { createdAt: 'desc' },
      take: 150,
      include: { thirdParty: { select: { name: true, documentType: true, documentNumber: true } }, order: { select: { number: true, total: true, paidAmount: true } }, reference: { select: { fullNumber: true } } },
    }),
    prisma.order.findMany({
      where: { isHistorical: false, status: { in: ['CONFIRMADO', 'PREPARACION', 'DESPACHADO', 'ENTREGADO', 'PARCIAL'] }, salesInvoices: { none: { kind: 'FACTURA', status: { notIn: ['ANULADA', 'RECHAZADA'] } } } },
      orderBy: { date: 'desc' },
      take: 50,
      select: { id: true, number: true, date: true, total: true, status: true, customer: { select: { name: true, thirdParty: { select: { id: true } } } } },
    }),
  ])
  const prov = providerStatus(await integrationEnv())
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Factura electrónica: <b>{prov.label}</b>. Resoluciones, emisor y proveedor se configuran en <Link className="underline" href="/admin/contabilidad?vista=facturacion">Contabilidad › Facturación electrónica</Link>.
        Cada factura aceptada se contabiliza (clientes, ingresos, IVA y costo de ventas); las retenciones que le practique el cliente bajan el saldo del pedido.
      </p>
      <DataTable title={`Pedidos por facturar (${pending.length})`} columns={['Pedido', 'Fecha', 'Cliente', 'Estado', 'Total', ...(canIssue ? ['Acción'] : [])]} minWidth={860} empty="Todos los pedidos vigentes están facturados."
        rows={pending.map((o) => ({ key: o.id, cells: [
          <span key="n" className="font-mono text-xs font-semibold">{o.number}</span>, <span key="d" className="text-xs">{formatDate(o.date)}</span>,
          <span key="c" className="text-xs">{o.customer?.name ?? 'Mostrador (consumidor final)'}</span>, <span key="s" className="text-xs">{o.status}</span>,
          <span key="t" className="text-xs font-semibold">{formatCOP(toNumber(o.total))}</span>,
          ...(canIssue ? [<FacturarDialog key="a" orderId={o.id} number={o.number} customerName={o.customer?.name ?? null} hasThirdParty={!o.customer || Boolean(o.customer.thirdParty)} />] : []),
        ] }))} />
      <DataTable title={`Facturas y notas (${docs.length})`} columns={['Documento', 'Fecha', 'Adquiriente', 'Total', 'Estado', ...(canIssue ? ['Acciones'] : [])]} minWidth={1080} empty="Aún no hay facturas electrónicas."
        rows={docs.map((d) => {
          const st = STATUS[d.status] ?? { label: d.status, tone: 'muted' as PillTone }
          const balance = d.order ? Math.max(0, toNumber(d.order.total) - toNumber(d.order.paidAmount)) : 0
          return {
            key: d.id,
            cells: [
              <div key="n" className="text-xs"><p className="font-mono font-semibold">{d.fullNumber}</p><p className="text-muted-foreground">{d.kind === 'FACTURA' ? 'Factura' : `Nota crédito de ${d.reference?.fullNumber ?? ''}`}{d.order ? ` · ${d.order.number}` : ''}</p>{d.cufe && <p className="break-all text-muted-foreground" title={d.cufe}>CUFE {d.cufe.slice(0, 16)}…</p>}</div>,
              <span key="f" className="whitespace-nowrap text-xs">{formatDate(d.issueDate)}{d.dueDate ? <span className="block text-muted-foreground">Vence {formatDate(d.dueDate)}</span> : null}</span>,
              <span key="a" className="text-xs">{d.thirdParty.documentType} {d.thirdParty.documentNumber}<span className="block">{d.thirdParty.name}</span></span>,
              <div key="t" className="text-xs"><p className="font-semibold">{formatCOP(toNumber(d.total))}</p><p className="text-muted-foreground">IVA {formatCOP(toNumber(d.vat))}{toNumber(d.withholdings) > 0 ? ` · ret. ${formatCOP(toNumber(d.withholdings))}` : ''}</p>{d.kind === 'FACTURA' && d.order && <p className="text-muted-foreground">Saldo pedido {formatCOP(balance)}</p>}</div>,
              <div key="s" className="space-y-1"><Pill tone={st.tone}>{st.label}</Pill>{d.environment === 'PRUEBAS' && <p className="text-xs text-muted-foreground">Habilitación{d.provider === 'simulado' ? ' · simulado' : ''}</p>}{['RECHAZADA', 'ERROR', 'PENDIENTE'].includes(d.status) && d.dianMessage && <p className="text-xs text-destructive">{d.dianMessage}</p>}</div>,
              ...(canIssue ? [
                <div key="x" className="flex flex-wrap gap-2">
                  {['RECHAZADA', 'ERROR', 'PENDIENTE'].includes(d.status) && <ActionDialog label="Reenviar" title={`Reenviar ${d.fullNumber}`} description="Se reenvía con el mismo número." endpoint={`/api/facturacion/${d.id}/reenviar`} icon="send" variant="outline" size="sm" submitLabel="Reenviar" fields={[]} />}
                  {d.kind === 'FACTURA' && d.status === 'ACEPTADA' && (
                    <>
                      <ActionDialog label="Retenciones" title={`Retenciones del cliente sobre ${d.fullNumber}`} description="Registre las que el cliente le practicó (aparecen en su certificado o en el soporte de pago). Bajan el saldo del pedido." endpoint={`/api/facturacion/${d.id}/retenciones`} icon="clipboard" variant="outline" size="sm" fields={[
                        { name: 'retefuente', label: 'Retención en la fuente', type: 'number' }, { name: 'reteiva', label: 'ReteIVA', type: 'number' }, { name: 'reteica', label: 'ReteICA', type: 'number' },
                      ]} />
                      <ActionDialog label="Nota crédito" title={`Nota crédito sobre ${d.fullNumber}`} description="Anulación: revierte toda la factura (y si la mercancía vuelve, entra al inventario). Otros conceptos: ajuste por valor sin IVA." endpoint={`/api/facturacion/${d.id}/nota-credito`} icon="power" variant="outline" size="sm" submitLabel="Emitir nota" fields={[
                        { name: 'concept', label: 'Concepto', type: 'select', required: true, defaultValue: '2', options: [{ value: '2', label: 'Anulación de la factura' }, { value: '3', label: 'Rebaja o descuento' }, { value: '4', label: 'Ajuste de precio' }, { value: '5', label: 'Otros' }] },
                        { name: 'returnGoods', label: 'La mercancía regresa (solo anulación)', type: 'select', options: [{ value: 'true', label: 'Sí, entra al inventario' }, { value: 'false', label: 'No' }] },
                        { name: 'amount', label: 'Valor sin IVA (si no es anulación)', type: 'number' },
                        { name: 'taxRate', label: 'IVA del ajuste (%)', type: 'number', defaultValue: '19' },
                        { name: 'reason', label: 'Motivo', type: 'textarea', required: true },
                      ]} />
                    </>
                  )}
                </div>,
              ] : []),
            ],
          }
        })} />
    </div>
  )
}
