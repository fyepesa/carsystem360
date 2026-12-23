import { after } from 'next/server'
import { checkRoasAlerts, loadCampaigns } from '@/lib/marketing'
import { CAMPAIGN_CHANNELS, CAMPAIGN_TYPES, opts } from '@/lib/catalogs'
import { prisma } from '@/lib/db'
import { EMAIL_CHANNEL } from '@/lib/email-marketing'
import { cutScenario, type CampaignMetrics } from '@/lib/marketing-rules'
import { formatCOP, formatInt } from '@/lib/format'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill } from '@/components/admin/module-ui'

const n = (v: number | null) => (v === null ? '—' : formatInt(v))
const x = (v: number | null) => (v === null ? 'Sin inversión' : `${v.toLocaleString('es-CO', { maximumFractionDigits: 2 })}×`)

function Funnel({ c }: { c: CampaignMetrics }) {
  const steps = [
    { label: 'Alcance', v: c.reach },
    { label: 'Clics', v: c.clicks },
    { label: 'Contactos', v: c.contacts === null ? null : c.contacts + c.newRequests },
    { label: 'Cotizaciones', v: c.quotes },
    { label: 'Ventas', v: c.sales },
  ]
  const top = Math.max(...steps.map((s) => s.v ?? 0), 1)
  return (
    <div className="space-y-1">
      {steps.map((s) => (
        <div key={s.label} className="flex items-center gap-2 text-xs">
          <span className="w-20 shrink-0 text-muted-foreground">{s.label}</span>
          <div className="h-2 flex-1 rounded-full bg-muted">
            <div className="h-2 rounded-full bg-primary" style={{ width: `${s.v ? Math.max(2, (Math.log10(s.v + 1) / Math.log10(top + 1)) * 100) : 0}%` }} />
          </div>
          <span className="w-14 text-right tabular-nums">{n(s.v)}</span>
        </div>
      ))}
    </div>
  )
}

const loadDetails = () => prisma.campaign.findMany({ select: { id: true, code: true, name: true, channel: true, type: true, startDate: true, endDate: true, investment: true, objective: true, utmCampaign: true, reach: true, clicks: true, contactsRegistered: true } })
type CampaignDetail = Awaited<ReturnType<typeof loadDetails>>[number]
const day = (d: Date | null) => (d ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(d) : '')

function EditCampaign({ c }: { c?: CampaignDetail }) {
  if (!c) return null
  // En las campañas de correo el sistema lleva el canal, el tipo y los clics.
  const email = c.channel === EMAIL_CHANNEL
  const num = (v: number | null) => (v === null ? '' : String(v))
  return (
    <ActionDialog label="Editar" title={`Editar ${c.code}`} description={`Las cotizaciones y ventas salen de los pedidos y no se editan.${c.utmCampaign ? ` Enlace: ?c=${c.utmCampaign}.` : ''}`} endpoint={`/api/marketing/campanas/${c.id}`} method="PATCH" sendEmpty icon="check" variant="outline" size="sm" submitLabel="Guardar campaña"
      fields={[
        { name: 'name', label: 'Nombre de la campaña', required: true, full: true, defaultValue: c.name },
        ...(email ? [] : [
          { name: 'channel', label: 'Canal', type: 'select' as const, required: true, options: opts(CAMPAIGN_CHANNELS), defaultValue: c.channel },
          { name: 'type', label: 'Tipo', type: 'select' as const, required: true, options: opts(CAMPAIGN_TYPES), defaultValue: c.type },
        ]),
        { name: 'startDate', label: 'Fecha de inicio', type: 'date', required: true, defaultValue: day(c.startDate) },
        { name: 'endDate', label: 'Fecha de fin', type: 'date', defaultValue: day(c.endDate) },
        { name: 'investment', label: 'Inversión (COP)', type: 'number', required: true, defaultValue: String(Number(c.investment)), hint: 'Cambia el ROAS de la campaña.' },
        ...(c.utmCampaign ? [] : [{ name: 'codigoEnlace', label: 'Código del enlace (?c=)', placeholder: 'LANZA-CS360', hint: 'No se puede cambiar después.' }]),
        { name: 'reach', label: 'Alcance', type: 'number', defaultValue: num(c.reach) },
        ...(email ? [] : [{ name: 'clicks', label: 'Clics', type: 'number' as const, defaultValue: num(c.clicks) }]),
        { name: 'contactsRegistered', label: 'Contactos que informa la plataforma', type: 'number', defaultValue: num(c.contactsRegistered) },
        { name: 'objective', label: 'Objetivo', type: 'textarea', defaultValue: c.objective ?? '' },
      ]} />
  )
}

export async function CampaignsTab({ canManage }: { canManage: boolean }) {
  let data: Awaited<ReturnType<typeof loadCampaigns>>
  let details: Map<string, CampaignDetail>
  try {
    const [d, list] = await Promise.all([loadCampaigns(), canManage ? loadDetails() : []])
    data = d
    details = new Map(list.map((c) => [c.code, c]))
  } catch (e) {
    console.error('No se pudieron cargar las campañas', e)
    return <LoadError what="las campañas" />
  }
  const { metrics, umbral } = data
  // Alerta automática por correo: al consultar el tablero se avisa (máximo una vez cada 24 h por campaña).
  if (metrics.some((m) => m.bajoUmbral)) {
    after(async () => {
      try { await checkRoasAlerts(false) } catch (e) { console.error('No se pudo revisar el ROAS', e) }
    })
  }
  const paid = metrics.filter((m) => m.started && m.investment > 0)
  const inv = paid.reduce((s, m) => s + m.investment, 0)
  const ventas = paid.reduce((s, m) => s + m.salesValue, 0)
  const prop = cutScenario(metrics, 20, 'proporcional')
  const worst = cutScenario(metrics, 20, 'por_roas')
  const bajo = metrics.filter((m) => m.bajoUmbral)

  return (
    <div className="space-y-6">
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="surface-card p-5"><p className="text-xs text-muted-foreground">Inversión en pauta (campañas iniciadas)</p><p className="text-2xl font-bold">{formatCOP(inv)}</p></div>
        <div className="surface-card p-5"><p className="text-xs text-muted-foreground">Ventas de campañas pagas</p><p className="text-2xl font-bold">{formatCOP(ventas)}</p></div>
        <div className="surface-card p-5"><p className="text-xs text-muted-foreground">ROAS total de la pauta</p><p className="text-2xl font-bold">{inv > 0 ? x(Math.round((ventas / inv) * 100) / 100) : '—'}</p></div>
        <div className="surface-card p-5">
          <p className="text-xs text-muted-foreground">Umbral de alerta</p>
          <p className="text-2xl font-bold">{x(umbral)}</p>
          <p className="mt-1 text-xs">{bajo.length ? <Pill tone="red">{bajo.length} bajo el umbral</Pill> : <Pill tone="turquoise">Todas sobre el umbral</Pill>}</p>
        </div>
      </section>

      {canManage && (
        <div className="flex flex-wrap gap-2">
          <ActionDialog
            label="Cambiar umbral de ROAS"
            title="Umbral de ROAS"
            description="Si una campaña con inversión queda por debajo, se avisa por correo al equipo de marketing (evento marketing.roas_bajo), máximo una vez al día por campaña. Se revisa sola cada mañana y al abrir este tablero."
            endpoint="/api/marketing/configuracion"
            method="PATCH"
            variant="outline"
            fixed={{ clave: 'marketing.roas_umbral' }}
            fields={[{ name: 'valor', label: 'Umbral (veces la inversión)', type: 'text', required: true, defaultValue: String(umbral), hint: 'Ejemplo: 1,5 significa que cada peso invertido debe volver como 1,5 pesos en ventas.' }]}
          />
          <ActionDialog
            label="Enviar alertas ahora"
            title="Enviar alertas de ROAS"
            description={bajo.length ? `Se enviará una alerta al equipo de marketing por: ${bajo.map((b) => b.code).join(', ')}.` : 'Ninguna campaña con inversión está bajo el umbral.'}
            endpoint="/api/marketing/alertas"
            variant="outline"
            icon="send"
            fields={[]}
            submitLabel="Enviar"
          />
        </div>
      )}

      <DataTable
        title="Retorno por campaña"
        subtitle="ROAS = ventas atribuidas ÷ inversión. Costo por venta = inversión ÷ ventas. Suma la línea base del expediente y lo medido por el MVP con el enlace ?c=."
        columns={['Campaña', 'Inversión', 'Cotiz. (MVP)', 'Ventas (MVP)', 'Valor ventas', 'ROAS', 'Costo por venta', 'Cierre', ...(canManage ? ['Acciones'] : [])]}
        minWidth={canManage ? 1080 : 980}
        rows={metrics.map((c) => ({
          key: c.code,
          cells: [
            <div key="c"><p className="font-mono text-xs font-semibold">{c.code}</p><p className="text-xs">{c.name}</p><p className="text-xs text-muted-foreground">{c.channel}</p></div>,
            <span key="i" className="text-xs">{formatCOP(c.investment)}</span>,
            <span key="q" className="text-xs">{c.quotes} ({c.newQuotes})</span>,
            <span key="s" className="text-xs">{c.sales} ({c.newSales})</span>,
            <span key="v" className="text-xs">{formatCOP(c.salesValue)}</span>,
            <span key="r">{!c.started ? <Pill tone="muted">Por iniciar</Pill> : c.roas === null ? <span className="text-xs text-muted-foreground">Sin inversión</span> : <Pill tone={c.bajoUmbral ? 'red' : 'turquoise'}>{x(c.roas)}</Pill>}</span>,
            <span key="cp" className="text-xs">{c.costPerSale === null ? '—' : formatCOP(c.costPerSale)}</span>,
            <span key="cr" className="text-xs">{c.closeRate === null ? '—' : `${c.closeRate.toLocaleString('es-CO')} %`}</span>,
            ...(canManage ? [<EditCampaign key="e" c={details.get(c.code)} />] : []),
          ],
        }))}
      />

      <section className="surface-card p-6">
        <h2 className="text-base font-semibold">Embudo por campaña</h2>
        <p className="mb-4 text-xs text-muted-foreground">Alcance y clics vienen de cada plataforma; contactos, cotizaciones y ventas suman lo registrado. Escala logarítmica para comparar etapas.</p>
        <div className="grid gap-6 md:grid-cols-2">
          {metrics.map((c) => (
            <div key={c.code}>
              <p className="mb-2 text-sm font-medium">{c.code} · {c.name}</p>
              <Funnel c={c} />
            </div>
          ))}
        </div>
      </section>

      <section className="surface-card p-6">
        <h2 className="text-base font-semibold">Escenario: 20 % menos de inversión</h2>
        <p className="mb-4 text-xs text-muted-foreground">
          Recorte de {formatCOP(prop.recorte)} sobre {formatCOP(inv)}. Supuesto: cada campaña conserva su ROAS actual (es una estimación, no una predicción).
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          {[{ t: 'Recorte parejo en todas', s: prop }, { t: 'Recorte desde la de peor ROAS', s: worst }].map(({ t, s }) => (
            <div key={t} className="rounded-lg border p-4">
              <p className="text-sm font-semibold">{t}</p>
              <table className="mt-2 w-full text-xs">
                <thead><tr className="text-left text-muted-foreground"><th className="font-normal">Campaña</th><th className="font-normal">Inversión</th><th className="font-normal">Nueva</th><th className="font-normal">Ventas estimadas</th></tr></thead>
                <tbody>
                  {s.lineas.map((l) => (
                    <tr key={l.code} className="border-t"><td className="py-1">{l.code}</td><td>{formatCOP(l.investment)}</td><td>{formatCOP(l.newInvestment)}</td><td>{formatCOP(l.newSalesValue)}</td></tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-xs">Ventas: {formatCOP(s.ventasAntes)} → <strong>{formatCOP(s.ventasDespues)}</strong> (se dejan de vender {formatCOP(s.ventasPerdidas)}).</p>
            </div>
          ))}
        </div>
        {paid.length > 1 && (
          <p className="mt-3 text-sm">
            <strong>Lectura:</strong> recortar desde la campaña de peor ROAS pierde {formatCOP(prop.ventasPerdidas - worst.ventasPerdidas)} menos en ventas que el recorte parejo.
          </p>
        )}
      </section>

      <section className="surface-card p-6 text-sm">
        <h2 className="text-base font-semibold">Enlaces con código de campaña</h2>
        <p className="mt-1 text-xs text-muted-foreground">Comparta estos enlaces en cada pieza. La solicitud y la cotización quedan atribuidas a la campaña.</p>
        <ul className="mt-3 space-y-1 font-mono text-xs">
          {metrics.map((c) => <li key={c.code}>/catalogo?c={c.code}</li>)}
        </ul>
      </section>
    </div>
  )
}
