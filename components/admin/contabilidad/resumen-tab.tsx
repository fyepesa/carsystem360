import Link from 'next/link'
import { prisma } from '@/lib/db'
import { formatCOP, formatInt } from '@/lib/format'
import { getConfig, getEmpresa } from '@/lib/contabilidad/config'
import { financialStatements, rangeFromQuery, vatSummary } from '@/lib/contabilidad/informes'
import { resolutionStatus } from '@/lib/contabilidad/reglas'
import { providerStatus } from '@/lib/integraciones/factura-electronica'
import { integrationEnv } from '@/lib/plataforma/tenancy'
import { toNumber } from '@/lib/contabilidad/asientos'
import { LoadError } from '@/components/admin/module-ui'
import { Note, Stat } from '@/components/admin/contabilidad/ui'

export async function ResumenTab() {
  return renderResumenTab().catch((e: unknown) => {
    console.error('No se pudo cargar el resumen contable', e)
    return <LoadError what="el resumen contable" />
  })
}

async function renderResumenTab() {
  const { from, to } = rangeFromQuery()
  const yearStart = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date()).slice(0, 4)}-01-01T00:00:00-05:00`)
  const [cfg, empresa, month, year, entries, resolutions, payables, vat] = await Promise.all([
    getConfig(), getEmpresa(), financialStatements(from, to), financialStatements(yearStart, to),
    prisma.journalEntry.count({ where: { date: { gte: from, lt: to }, status: 'CONTABILIZADO' } }),
    prisma.invoiceResolution.findMany({ where: { documentKind: 'FACTURA', active: true } }),
    prisma.purchaseInvoice.aggregate({ where: { status: { in: ['PENDIENTE', 'PARCIAL'] } }, _sum: { total: true, paidAmount: true } }),
    getConfig().then((c) => vatSummary(from, to, c.cuentas.ivaGenerado, c.cuentas.ivaDescontable)),
  ])
  const prov = providerStatus(await integrationEnv())
  const now = new Date()
  const usable = resolutions.map((r) => ({ r, s: resolutionStatus(r, now) })).filter((x) => x.s.usable)
  const cxp = toNumber(payables._sum.total) - toNumber(payables._sum.paidAmount)
  const warnings: string[] = []
  if (!empresa.configured) warnings.push('Configure los datos de la empresa (NIT, régimen, responsabilidades) en Parametrización: los exige la factura electrónica.')
  if (usable.length === 0) warnings.push('No hay una resolución de numeración DIAN vigente: no se pueden emitir facturas.')
  usable.filter((x) => x.s.warning).forEach((x) => warnings.push(`Resolución ${x.r.resolutionNumber}: ${x.s.warning}`))
  if (!month.situacion.cuadra) warnings.push('El estado de situación financiera no cuadra: revise los saldos iniciales.')

  return (
    <div className="space-y-6">
      {warnings.map((w) => <Note key={w} tone="warn">{w}</Note>)}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Ingresos del mes" value={formatCOP(month.resultados.ingresosOperacionales)} hint={`Año: ${formatCOP(year.resultados.ingresosOperacionales)}`} />
        <Stat label="Utilidad del mes" value={formatCOP(month.resultados.utilidadNeta)} tone={month.resultados.utilidadNeta < 0 ? 'bad' : 'good'} hint={`Año: ${formatCOP(year.resultados.utilidadNeta)}`} />
        <Stat label={vat.saldo >= 0 ? 'IVA del mes por pagar' : 'IVA del mes a favor'} value={formatCOP(Math.abs(vat.saldo))} hint={`Generado ${formatCOP(vat.generado)} · descontable ${formatCOP(vat.descontable)}`} />
        <Stat label="Comprobantes del mes" value={formatInt(entries)} />
        <Stat label="Activo" value={formatCOP(month.situacion.activo)} />
        <Stat label="Pasivo" value={formatCOP(month.situacion.pasivo)} />
        <Stat label="Patrimonio (con resultado)" value={formatCOP(month.situacion.totalPatrimonio)} />
        <Stat label="Cuentas por pagar" value={formatCOP(cxp)} hint="Facturas de proveedores pendientes" />
      </div>
      <section className="surface-card space-y-2 p-5 text-sm">
        <h2 className="text-base font-semibold">Cómo se alimenta la contabilidad</h2>
        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
          <li><b>Factura de venta</b> (Ventas y pedidos › Facturas): clientes contra ingresos e IVA generado, y el costo de la mercancía contra inventario. Los pagos recibidos antes de facturar se cruzan como anticipo.</li>
          <li><b>Pagos de pedidos</b>: recibo de caja a caja (efectivo) o bancos (demás medios) desde el {cfg.fechaInicio}.</li>
          <li><b>Factura de proveedor</b> (Proveedores y compras › Cuentas por pagar): inventario o gasto, IVA descontable y retenciones según el tercero; los pagos generan comprobante de egreso.</li>
          <li><b>Notas contables y saldos iniciales</b>: en Comprobantes. Los periodos cerrados no admiten cambios.</li>
        </ul>
        <p className="text-muted-foreground">
          Factura electrónica: <b>{prov.label}</b>{prov.misconfigured ? ` — ${prov.misconfigured}` : ''}. Detalle en <Link className="underline" href="/admin/contabilidad?vista=facturacion">Facturación electrónica</Link>.
        </p>
      </section>
    </div>
  )
}
