// Los 9 indicadores de la guía (sección 3), en funciones puras para probarlas con Vitest.
// Línea base = datos históricos del expediente (isHistorical). Actual = lo registrado por el MVP desde su lanzamiento.
// Las metas tienen valor por defecto y se ajustan en Configuración con la clave kpi.meta.<id>.

export type Sentido = 'menor' | 'mayor'
export type Unidad = 'h' | '%' | 'x'
export type Estado = 'verde' | 'amarillo' | 'rojo' | 'sin_datos'

export interface KpiDef {
  id: string
  nombre: string
  descripcion: string
  unidad: Unidad
  sentido: Sentido
  metaDefault: number
  /** Quién fija la meta según la guía. */
  responsableMeta: string
}

export const KPI_DEFS: KpiDef[] = [
  { id: 'tiempo_respuesta', nombre: 'Tiempo de respuesta (mediana)', descripcion: 'Mediana de horas entre la entrada de la solicitud y el envío del precio o la primera respuesta del asesor.', unidad: 'h', sentido: 'menor', metaDefault: 1, responsableMeta: 'Guía: menor que la línea base de 4 h' },
  { id: 'respuestas_automaticas', nombre: 'Respuestas automáticas', descripcion: 'Porcentaje de solicitudes del catálogo que la API respondió sola con precio y vigencia.', unidad: '%', sentido: 'mayor', metaDefault: 60, responsableMeta: 'La mesa' },
  { id: 'tasa_cierre', nombre: 'Tasa de cierre', descripcion: 'Cotizaciones ganadas sobre cotizaciones cerradas (ganadas, perdidas o vencidas).', unidad: '%', sentido: 'mayor', metaDefault: 50, responsableMeta: 'Gerencia: 50 % (línea base 45,8 %)' },
  { id: 'cotizaciones_con_canal', nombre: 'Cotizaciones con canal', descripcion: 'Porcentaje de cotizaciones con el canal de entrada registrado.', unidad: '%', sentido: 'mayor', metaDefault: 100, responsableMeta: 'Guía: 100 %' },
  { id: 'recuperadas_recordatorio', nombre: 'Recuperadas tras recordatorio', descripcion: 'Cotizaciones con recordatorio de seguimiento que terminaron en venta.', unidad: '%', sentido: 'mayor', metaDefault: 20, responsableMeta: 'E-Commerce' },
  { id: 'venta_cruzada', nombre: 'Venta cruzada', descripcion: 'Pedidos con dos o más referencias distintas.', unidad: '%', sentido: 'mayor', metaDefault: 15, responsableMeta: 'E-Commerce' },
  { id: 'conversion_segmento', nombre: 'Conversión por segmento', descripcion: 'Tasa de cierre por tipo de cliente (taller y particular). Se muestra el segmento más bajo.', unidad: '%', sentido: 'mayor', metaDefault: 45.8, responsableMeta: 'La mesa' },
  { id: 'roas_campana', nombre: 'ROAS por campaña', descripcion: 'Ventas atribuidas sobre inversión, en campañas con inversión registrada. Se muestra el total.', unidad: 'x', sentido: 'mayor', metaDefault: 2, responsableMeta: 'Gerencia: 2× (línea base 1,07×)' },
  { id: 'ab_recordatorio', nombre: 'Conversión A/B del recordatorio', descripcion: 'Conversión de cada versión del recordatorio; gana la que convierte mejor.', unidad: '%', sentido: 'mayor', metaDefault: 20, responsableMeta: 'Gana la versión que convierte mejor' },
]

export interface QuoteRow {
  historical: boolean
  auto: boolean
  channel: string | null
  status: string
  responseHours: number | null
  customerType: string | null
}
export interface ReminderRow { version: string | null; converted: boolean }
export interface CampaignRow { code: string; investment: number; baselineSales: number; newSales: number }

export interface KpiInput {
  quotes: QuoteRow[]
  /** Horas a la primera respuesta del asesor en solicitudes públicas sin existencias (MVP). */
  advisorResponseHours: number[]
  /** Solicitudes públicas que fueron al asesor (MVP). */
  advisorRequests: number
  /** Número de referencias distintas por pedido del MVP. */
  orderDistinctProducts: number[]
  reminders: ReminderRow[]
  campaigns: CampaignRow[]
}

export interface KpiDetalle { etiqueta: string; lineaBase: number | null; actual: number | null; n: number }
export interface KpiValue extends KpiDef {
  lineaBase: number | null
  actual: number | null
  meta: number
  estado: Estado
  /** Casos que sustentan el valor actual. */
  n: number
  nota: string | null
  detalle: KpiDetalle[]
}

const r1 = (n: number) => Math.round(n * 10) / 10
const r2 = (n: number) => Math.round(n * 100) / 100
const pctOf = (a: number, b: number) => (b > 0 ? r1((a / b) * 100) : null)

export function median(values: number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  if (!v.length) return null
  const m = Math.floor(v.length / 2)
  return r2(v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2)
}

export const WON = new Set(['ACEPTADA', 'CONVERTIDA'])
export const LOST = new Set(['RECHAZADA', 'VENCIDA'])
const NO_CHANNEL = new Set(['', 'sin registro', 'no registrado', 'desconocido', '-', 'n/a'])
export const hasChannel = (c: string | null) => !!c && !NO_CHANNEL.has(c.trim().toLowerCase())

function closeRate(rows: QuoteRow[]): { rate: number | null; n: number } {
  const won = rows.filter((q) => WON.has(q.status)).length
  const closed = won + rows.filter((q) => LOST.has(q.status)).length
  return { rate: pctOf(won, closed), n: closed }
}

/** Semáforo: verde cumple la meta; amarillo mejora o iguala la línea base sin llegar a la meta; rojo en otro caso. */
export function estadoDe(actual: number | null, lineaBase: number | null, meta: number, sentido: Sentido): Estado {
  if (actual === null) return 'sin_datos'
  const better = (a: number, b: number) => (sentido === 'menor' ? a <= b : a >= b)
  if (better(actual, meta)) return 'verde'
  if (lineaBase !== null && better(actual, lineaBase)) return 'amarillo'
  return 'rojo'
}

/** Calcula los 9 indicadores. `metas` reemplaza la meta por defecto de cada id. */
export function computeKpis(input: KpiInput, metas: Record<string, number> = {}): KpiValue[] {
  const hist = input.quotes.filter((q) => q.historical)
  const cur = input.quotes.filter((q) => !q.historical)
  const out: Record<string, Omit<KpiValue, keyof KpiDef | 'meta' | 'estado'>> = {}

  // 1. Tiempo de respuesta: mediana (MEDIAN) de horas.
  const curHours = [...cur.map((q) => q.responseHours).filter((h): h is number => h !== null), ...input.advisorResponseHours]
  out.tiempo_respuesta = {
    lineaBase: median(hist.map((q) => q.responseHours).filter((h): h is number => h !== null)),
    actual: median(curHours), n: curHours.length,
    nota: 'Incluye respuestas automáticas y respuestas del asesor desde la bandeja.', detalle: [],
  }

  // 2. Respuestas automáticas.
  const autos = cur.filter((q) => q.auto).length
  out.respuestas_automaticas = {
    lineaBase: 0, actual: pctOf(autos, autos + input.advisorRequests), n: autos + input.advisorRequests,
    nota: 'Antes del MVP todas las respuestas eran manuales (0 %).',
    detalle: [{ etiqueta: 'Automáticas', lineaBase: 0, actual: autos, n: autos }, { etiqueta: 'A la bandeja del asesor', lineaBase: null, actual: input.advisorRequests, n: input.advisorRequests }],
  }

  // 3. Tasa de cierre.
  const ch = closeRate(hist)
  const cc = closeRate(cur)
  out.tasa_cierre = { lineaBase: ch.rate, actual: cc.rate, n: cc.n, nota: cc.n === 0 ? 'Aún no hay cotizaciones del MVP cerradas como ganadas o perdidas.' : null, detalle: [] }

  // 4. Cotizaciones con canal.
  out.cotizaciones_con_canal = {
    lineaBase: pctOf(hist.filter((q) => hasChannel(q.channel)).length, hist.length),
    actual: pctOf(cur.filter((q) => hasChannel(q.channel)).length, cur.length), n: cur.length,
    nota: 'En el MVP el canal es obligatorio al cotizar y en la solicitud pública.', detalle: [],
  }

  // 5. Recuperadas tras recordatorio.
  const rec = input.reminders
  out.recuperadas_recordatorio = {
    lineaBase: null, actual: pctOf(rec.filter((x) => x.converted).length, rec.length), n: rec.length,
    nota: rec.length ? null : 'Sin registro en el expediente; se mide con los recordatorios de la fase 5.', detalle: [],
  }

  // 6. Venta cruzada.
  const od = input.orderDistinctProducts
  out.venta_cruzada = {
    lineaBase: null, actual: pctOf(od.filter((n) => n >= 2).length, od.length), n: od.length,
    nota: od.length ? null : 'Sin registro en el expediente; se mide con los pedidos del MVP.', detalle: [],
  }

  // 7. Conversión por segmento.
  const segs = ['TALLER', 'PARTICULAR']
  const det7 = segs.map((s) => {
    const h = closeRate(hist.filter((q) => q.customerType === s))
    const c = closeRate(cur.filter((q) => q.customerType === s))
    return { etiqueta: s === 'TALLER' ? 'Taller' : 'Particular', lineaBase: h.rate, actual: c.rate, n: c.n }
  })
  const minOf = (xs: (number | null)[]) => {
    const v = xs.filter((x): x is number => x !== null)
    return v.length ? Math.min(...v) : null
  }
  out.conversion_segmento = {
    lineaBase: minOf(det7.map((d) => d.lineaBase)), actual: minOf(det7.map((d) => d.actual)), n: det7.reduce((a, d) => a + d.n, 0),
    nota: 'Valor principal = segmento con menor conversión.', detalle: det7,
  }

  // 8. ROAS por campaña (solo campañas con inversión).
  const paid = input.campaigns.filter((c) => c.investment > 0)
  const inv = paid.reduce((a, c) => a + c.investment, 0)
  const baseSales = paid.reduce((a, c) => a + c.baselineSales, 0)
  const newSales = paid.reduce((a, c) => a + c.newSales, 0)
  out.roas_campana = {
    lineaBase: inv > 0 ? r2(baseSales / inv) : null,
    actual: inv > 0 && newSales > 0 ? r2((baseSales + newSales) / inv) : null,
    n: paid.length,
    nota: `${input.campaigns.length - paid.length} campaña(s) sin inversión registrada no entran al ROAS.${newSales > 0 ? '' : ' Aún no hay ventas nuevas atribuidas por código de campaña.'}`,
    detalle: input.campaigns.map((c) => ({
      etiqueta: c.code,
      lineaBase: c.investment > 0 ? r2(c.baselineSales / c.investment) : null,
      actual: c.investment > 0 && c.newSales > 0 ? r2((c.baselineSales + c.newSales) / c.investment) : null,
      n: c.newSales > 0 ? 1 : 0,
    })),
  }

  // 9. A/B del recordatorio.
  const det9 = ['A', 'B'].map((v) => {
    const rows = rec.filter((x) => x.version === v)
    return { etiqueta: `Versión ${v}`, lineaBase: null, actual: pctOf(rows.filter((x) => x.converted).length, rows.length), n: rows.length }
  })
  const best = det9.filter((d) => d.actual !== null).sort((a, b) => (b.actual ?? 0) - (a.actual ?? 0))[0]
  out.ab_recordatorio = {
    lineaBase: null, actual: best?.actual ?? null, n: det9.reduce((a, d) => a + d.n, 0),
    nota: best ? `Va ganando la ${best.etiqueta.toLowerCase()}.` : 'Sin registro; se mide cuando la fase 5 envíe las versiones A y B.', detalle: det9,
  }

  return KPI_DEFS.map((d) => {
    const meta = Number.isFinite(metas[d.id]) ? metas[d.id] : d.metaDefault
    const v = out[d.id]
    return { ...d, ...v, meta, estado: estadoDe(v.actual, v.lineaBase, meta, d.sentido) }
  })
}

/** Parsea la versión A/B guardada en la descripción del recordatorio («version:A»). */
export function reminderVersion(description: string | null): string | null {
  const m = /versi[oó]n\s*[:=]\s*([AB])\b/i.exec(description ?? '')
  return m ? m[1].toUpperCase() : null
}
