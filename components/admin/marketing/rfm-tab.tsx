import { loadRfm } from '@/lib/marketing'
import { RFM_SEGMENTS, type RfmSegment } from '@/lib/marketing-rules'
import { formatCOP } from '@/lib/format'
import { DataTable, LoadError, Pill, type PillTone } from '@/components/admin/module-ui'

const TONE: Record<RfmSegment, PillTone> = { Campeones: 'turquoise', Leales: 'electric', Potenciales: 'navy', 'En riesgo': 'orange', Dormidos: 'muted' }
const ACCION: Record<RfmSegment, string> = {
  Campeones: 'Cuidar: atención prioritaria y aviso de novedades. No necesitan descuento para comprar.',
  Leales: 'Venta cruzada: ofrecer el repuesto complementario de su última compra.',
  Potenciales: 'Segunda compra: recordatorio de la cotización y oferta de inauguración.',
  'En riesgo': 'Recuperar: llamada del asesor para saber por qué dejaron de comprar.',
  Dormidos: 'Reactivar con la campaña de WhatsApp solo si autorizaron seguimiento comercial.',
}

/** Cartera RFM (recencia, frecuencia, valor). Solo gerencia: la página solo la muestra con marketing.rfm. */
export async function RfmTab() {
  let rows: Awaited<ReturnType<typeof loadRfm>>
  try {
    rows = await loadRfm()
  } catch (e) {
    console.error('No se pudo calcular RFM', e)
    return <LoadError what="la cartera RFM" />
  }
  const total = rows.reduce((s, r) => s + r.valor, 0)
  const seg = RFM_SEGMENTS.map((s) => {
    const rs = rows.filter((r) => r.segmento === s)
    const valor = rs.reduce((a, r) => a + r.valor, 0)
    return { s, clientes: rs.length, valor, pct: total ? Math.round((valor / total) * 1000) / 10 : 0 }
  })

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Recencia = días desde la última compra; frecuencia = número de compras; valor = ventas antes de IVA. Cada dimensión se puntúa de 1 a 3 por terciles de la cartera (3 es mejor). Incluye ventas históricas y del MVP, sin pedidos cancelados ni devueltos.
      </p>
      <DataTable
        title="Valor por segmento"
        columns={['Segmento', 'Clientes', 'Valor', '% del valor', 'Acción sugerida']}
        minWidth={820}
        rows={seg.map((g) => ({
          key: g.s,
          cells: [
            <Pill key="s" tone={TONE[g.s]}>{g.s}</Pill>,
            <span key="c">{g.clientes}</span>,
            <span key="v" className="text-xs font-semibold">{formatCOP(g.valor)}</span>,
            <span key="p" className="text-xs">{g.pct.toLocaleString('es-CO')} %</span>,
            <p key="a" className="max-w-md text-xs text-muted-foreground">{ACCION[g.s]}</p>,
          ],
        }))}
      />
      <DataTable
        title={`Clientes (${rows.length})`}
        subtitle="Ordenados por valor."
        columns={['Cliente', 'Tipo', 'Recencia', 'Frecuencia', 'Valor', 'R-F-M', 'Segmento']}
        minWidth={860}
        empty="No hay ventas registradas."
        rows={rows.map((r) => ({
          key: r.customerId,
          cells: [
            <div key="n"><p className="font-mono text-xs font-semibold">{r.codigo}</p><p className="text-xs">{r.nombre}</p></div>,
            <span key="t" className="text-xs">{r.tipo === 'TALLER' ? 'Taller' : r.tipo === 'PARTICULAR' ? 'Particular' : r.tipo}</span>,
            <span key="r" className="text-xs">{r.recenciaDias} días</span>,
            <span key="f" className="text-xs">{r.frecuencia}</span>,
            <span key="v" className="text-xs font-semibold">{formatCOP(r.valor)}</span>,
            <span key="s" className="font-mono text-xs">{r.r}-{r.f}-{r.m}</span>,
            <Pill key="g" tone={TONE[r.segmento]}>{r.segmento}</Pill>,
          ],
        }))}
      />
    </div>
  )
}
