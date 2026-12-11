import { prisma } from '@/lib/db'
import { formatDate } from '@/lib/format'
import { getConfig } from '@/lib/contabilidad/config'
import { financialStatements, ledgerDetail, rangeFromQuery, trialBalanceReport, vatSummary, withholdingSummary } from '@/lib/contabilidad/informes'
import { DataTable, LoadError } from '@/components/admin/module-ui'
import { FilterForm, Note, Stat, money } from '@/components/admin/contabilidad/ui'

const INFORMES = [
  { value: 'balance', label: 'Balance de prueba' },
  { value: 'estados', label: 'Estados financieros' },
  { value: 'auxiliar', label: 'Libro auxiliar' },
  { value: 'impuestos', label: 'IVA y retenciones' },
]

export async function InformesTab(props: Parameters<typeof renderInformesTab>[0]) {
  return renderInformesTab(props).catch((e: unknown) => {
    console.error('No se pudo generar el informe', e)
    return <LoadError what="el informe" />
  })
}

async function renderInformesTab({ sp }: { sp: { informe?: string; desde?: string; hasta?: string; cuenta?: string; tercero?: string } }) {
  const informe = INFORMES.some((i) => i.value === sp.informe) ? sp.informe! : 'balance'
  const { from, to, desde, hasta } = rangeFromQuery(sp.desde, sp.hasta)
  const cuenta = (sp.cuenta ?? '').replace(/\D/g, '').slice(0, 10)
  const qs = new URLSearchParams({ desde, hasta, ...(informe === 'auxiliar' ? { informe, cuenta, ...(sp.tercero ? { tercero: sp.tercero } : {}) } : {}) }).toString()
  const thirdParties = informe === 'auxiliar' ? await prisma.thirdParty.findMany({ select: { id: true, name: true, documentNumber: true }, orderBy: { name: 'asc' }, take: 1000 }) : []
  const filter = (
    <FilterForm vista="informes" fields={[
      { name: 'informe', label: 'Informe', value: informe, options: INFORMES },
      { name: 'desde', label: 'Desde', type: 'date', value: desde },
      { name: 'hasta', label: 'Hasta', type: 'date', value: hasta },
      ...(informe === 'auxiliar' ? [
        { name: 'cuenta', label: 'Cuenta (o prefijo)', value: cuenta, placeholder: 'p. ej. 1305' },
        { name: 'tercero', label: 'Tercero', value: sp.tercero ?? '', options: [{ value: '', label: 'Todos' }, ...thirdParties.map((t) => ({ value: t.id, label: `${t.documentNumber} · ${t.name}` }))] },
      ] : []),
    ]} />
  )
  let body: React.ReactNode
  if (informe === 'balance') {
    const r = await trialBalanceReport(from, to)
    body = (
      <>
        <p className="text-sm"><a className="underline" href={`/api/contabilidad/exportar?${qs}`}>Descargar CSV (Excel)</a> · Débitos {money(r.totals.debit)} · Créditos {money(r.totals.credit)} {Math.abs(r.totals.debit - r.totals.credit) < 0.01 ? '· cuadra' : '· NO CUADRA'}</p>
        <DataTable title="Balance de prueba" subtitle="Saldos según la naturaleza de cada cuenta (positivo = saldo normal)." columns={['Código', 'Cuenta', 'Saldo inicial', 'Débitos', 'Créditos', 'Saldo final']} minWidth={900} empty="Sin movimientos en el rango."
          rows={r.rows.map((x) => ({ key: x.code, cells: [
            <span key="c" className={`font-mono text-xs ${x.level <= 2 ? 'font-bold' : ''}`}>{x.code}</span>,
            <span key="n" className={`text-xs ${x.level <= 2 ? 'font-semibold' : x.level >= 6 ? 'pl-3' : ''}`}>{x.name}</span>,
            <span key="o" className="text-xs">{money(x.opening)}</span>, <span key="d" className="text-xs">{money(x.debit)}</span>,
            <span key="k" className="text-xs">{money(x.credit)}</span>, <span key="f" className="text-xs font-semibold">{money(x.closing)}</span>,
          ] }))} />
      </>
    )
  } else if (informe === 'estados') {
    const r = await financialStatements(from, to)
    const s = r.situacion
    const res = r.resultados
    body = (
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="surface-card space-y-2 p-5 text-sm">
          <h2 className="text-base font-semibold">Estado de resultados ({desde} a {hasta})</h2>
          {[
            ['Ingresos operacionales', res.ingresosOperacionales], ['Costo de ventas', -res.costos], ['Utilidad bruta', res.utilidadBruta],
            ['Gastos operacionales', -res.gastosOperacionales], ['Utilidad operacional', res.utilidadOperacional], ['Ingresos y gastos no operacionales', res.noOperacionales],
            ['Impuesto de renta', -res.impuestoRenta], ['Utilidad (pérdida) neta', res.utilidadNeta],
          ].map(([l, v]) => <p key={l as string} className={`flex justify-between ${String(l).startsWith('Utilidad') ? 'border-t pt-1 font-semibold' : ''}`}><span>{l}</span><span>{money(v as number)}</span></p>)}
          <details className="text-xs"><summary className="cursor-pointer text-muted-foreground">Detalle por cuenta</summary>{r.detalleResultados.map((d) => <p key={d.code} className="flex justify-between"><span>{d.code} {d.name}</span><span>{money(d.value)}</span></p>)}</details>
        </section>
        <section className="surface-card space-y-2 p-5 text-sm">
          <h2 className="text-base font-semibold">Estado de situación financiera (a {hasta})</h2>
          {[['Activo', s.activo], ['Pasivo', s.pasivo], ['Patrimonio', s.patrimonio], ['Resultado del ejercicio', s.resultadoEjercicio], ['Total pasivo + patrimonio', s.pasivo + s.totalPatrimonio]].map(([l, v]) => (
            <p key={l as string} className={`flex justify-between ${String(l).startsWith('Total') ? 'border-t pt-1 font-semibold' : ''}`}><span>{l}</span><span>{money(v as number)}</span></p>
          ))}
          <p className={s.cuadra ? 'text-turquoise' : 'text-destructive'}>{s.cuadra ? 'Activo = pasivo + patrimonio.' : 'No cuadra: revise saldos iniciales y comprobantes.'}</p>
          <details className="text-xs"><summary className="cursor-pointer text-muted-foreground">Detalle por cuenta</summary>{r.detalleSituacion.map((d) => <p key={d.code} className="flex justify-between"><span>{d.code} {d.name}</span><span>{money(d.value)}</span></p>)}</details>
        </section>
      </div>
    )
  } else if (informe === 'auxiliar') {
    const r = cuenta ? await ledgerDetail(cuenta, from, to, sp.tercero || undefined) : null
    body = !cuenta ? <Note>Escriba una cuenta o prefijo (p. ej. 1305 clientes, 2205 proveedores, 1105 caja).</Note> : !r ? <Note tone="warn">La cuenta {cuenta} no existe.</Note> : (
      <>
        <p className="text-sm"><a className="underline" href={`/api/contabilidad/exportar?${qs}`}>Descargar CSV (Excel)</a> · Saldo inicial {money(r.opening)} · Saldo final <b>{money(r.closing)}</b>{r.truncated ? ' · se muestran las primeras 2.000 líneas' : ''}</p>
        <DataTable title={`Auxiliar ${r.account.code} ${r.account.name}`} columns={['Fecha', 'Comprobante', 'Cuenta', 'Tercero', 'Detalle', 'Débito', 'Crédito', 'Saldo']} minWidth={1100} empty="Sin movimientos en el rango."
          rows={r.rows.map((x) => ({ key: x.id, cells: [
            <span key="f" className="whitespace-nowrap text-xs">{formatDate(x.date)}</span>, <span key="c" className="font-mono text-xs">{x.doc}</span>,
            <span key="a" className="font-mono text-xs">{x.account}</span>, <span key="t" className="text-xs">{x.thirdParty}</span>, <span key="d" className="text-xs">{x.description}{x.ref ? ` · ${x.ref}` : ''}</span>,
            <span key="db" className="text-xs">{x.debit ? money(x.debit) : ''}</span>, <span key="cr" className="text-xs">{x.credit ? money(x.credit) : ''}</span>, <span key="s" className="text-xs font-semibold">{money(x.balance)}</span>,
          ] }))} />
      </>
    )
  } else {
    const cfg = await getConfig()
    const [v, w] = await Promise.all([vatSummary(from, to, cfg.cuentas.ivaGenerado, cfg.cuentas.ivaDescontable), withholdingSummary(from, to)])
    body = (
      <div className="space-y-6">
        <div className="grid gap-4 sm:grid-cols-3">
          <Stat label="IVA generado (ventas)" value={money(v.generado)} hint={`Base ${money(v.baseVentas)} · devoluciones ${money(v.devoluciones)}`} />
          <Stat label="IVA descontable (compras)" value={money(v.descontable)} hint={`Base ${money(v.baseCompras)}`} />
          <Stat label={v.saldo >= 0 ? 'IVA a pagar' : 'Saldo a favor'} value={money(Math.abs(v.saldo))} tone={v.saldo >= 0 ? 'bad' : 'good'} />
        </div>
        <DataTable title="Retenciones practicadas (por pagar)" subtitle="Base para el formulario 350 de la DIAN y la declaración de ReteICA del municipio." columns={['Cuenta', 'Concepto', 'Base', 'Valor']} minWidth={600} empty="Sin retenciones practicadas en el rango."
          rows={w.practicadas.map((x) => ({ key: x.code, cells: [<span key="c" className="font-mono text-xs">{x.code}</span>, <span key="n" className="text-xs">{x.name}</span>, <span key="b" className="text-xs">{money(x.base)}</span>, <span key="v" className="text-xs font-semibold">{money(x.value)}</span>] }))} />
        <DataTable title="Retenciones que nos practicaron (anticipo de impuestos)" columns={['Cuenta', 'Concepto', 'Base', 'Valor']} minWidth={600} empty="Sin retenciones sufridas en el rango."
          rows={w.sufridas.map((x) => ({ key: x.code, cells: [<span key="c" className="font-mono text-xs">{x.code}</span>, <span key="n" className="text-xs">{x.name}</span>, <span key="b" className="text-xs">{money(x.base)}</span>, <span key="v" className="text-xs font-semibold">{money(x.value)}</span>] }))} />
        <Note>Los valores salen de la contabilidad; la declaración la firma el contador o revisor fiscal. Verifique periodicidad (bimestral o cuatrimestral) y calendario tributario vigente en la DIAN.</Note>
      </div>
    )
  }
  return <div className="space-y-4">{filter}{body}</div>
}
