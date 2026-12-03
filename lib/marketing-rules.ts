// Reglas puras del frente de negocio (fase 5), sin red ni base de datos, para probarlas con Vitest:
// métricas de campaña (ROAS, costo por venta, embudo), escenario con menos inversión, cartera RFM,
// descuento automático por segmento + oferta (sin romper el margen mínimo) y plan de recordatorios A/B.
import { maxDiscountPct, round2 } from '@/lib/price-rules'

// ───────────── Campañas ─────────────

export interface CampaignRow {
  code: string
  name: string
  channel: string
  investment: number
  /** La campaña ya empezó (una campaña futura no dispara alertas). */
  started: boolean
  reach: number | null
  clicks: number | null
  contacts: number | null
  /** Línea base del expediente (campanas.csv). */
  baseQuotes: number
  baseSales: number
  baseSalesValue: number
  /** Medido por el MVP con el código ?c= (atribuciones). */
  newRequests: number
  newQuotes: number
  newSales: number
  newSalesValue: number
}

export interface CampaignMetrics extends CampaignRow {
  quotes: number
  sales: number
  salesValue: number
  /** Ventas / inversión. null si la campaña no tuvo inversión. */
  roas: number | null
  /** Inversión / número de ventas. null sin inversión o sin ventas. */
  costPerSale: number | null
  /** Conversión de cotización a venta (%). */
  closeRate: number | null
  bajoUmbral: boolean
}

export function campaignMetrics(rows: CampaignRow[], roasUmbral: number): CampaignMetrics[] {
  return rows.map((r) => {
    const quotes = r.baseQuotes + r.newQuotes
    const sales = r.baseSales + r.newSales
    const salesValue = r.baseSalesValue + r.newSalesValue
    const roas = r.investment > 0 ? round2(salesValue / r.investment) : null
    return {
      ...r, quotes, sales, salesValue, roas,
      costPerSale: r.investment > 0 && sales > 0 ? Math.round(r.investment / sales) : null,
      closeRate: quotes > 0 ? round2((sales / quotes) * 100) : null,
      bajoUmbral: r.started && roas !== null && roas < roasUmbral,
    }
  })
}

export interface ScenarioLine { code: string; investment: number; newInvestment: number; roas: number; salesValue: number; newSalesValue: number }
export interface Scenario { recorte: number; lineas: ScenarioLine[]; ventasAntes: number; ventasDespues: number; ventasPerdidas: number }

/**
 * Escenario con X % menos de inversión total (supuesto: cada campaña mantiene su ROAS).
 * - proporcional: todas las campañas con inversión bajan el mismo porcentaje;
 * - por_roas: el recorte sale primero de la campaña con peor ROAS, luego de la siguiente.
 */
export function cutScenario(rows: CampaignMetrics[], pct: number, modo: 'proporcional' | 'por_roas'): Scenario {
  const paid = rows.filter((r) => r.started && r.investment > 0 && r.roas !== null)
  const total = paid.reduce((s, r) => s + r.investment, 0)
  let recorte = total * (pct / 100)
  const nueva = new Map<string, number>()
  if (modo === 'proporcional') {
    for (const r of paid) nueva.set(r.code, r.investment * (1 - pct / 100))
  } else {
    for (const r of [...paid].sort((a, b) => a.roas! - b.roas!)) {
      const quita = Math.min(r.investment, recorte)
      recorte -= quita
      nueva.set(r.code, r.investment - quita)
    }
  }
  const lineas = paid.map((r) => ({
    code: r.code, investment: r.investment, newInvestment: Math.round(nueva.get(r.code)!), roas: r.roas!,
    salesValue: r.salesValue, newSalesValue: Math.round(nueva.get(r.code)! * r.roas!),
  }))
  const ventasAntes = lineas.reduce((s, l) => s + l.salesValue, 0)
  const ventasDespues = lineas.reduce((s, l) => s + l.newSalesValue, 0)
  return { recorte: Math.round(total * (pct / 100)), lineas, ventasAntes, ventasDespues, ventasPerdidas: ventasAntes - ventasDespues }
}

// ───────────── Cartera RFM ─────────────

export interface Purchase { customerId: string; date: Date; value: number }
export interface RfmRow {
  customerId: string
  recenciaDias: number
  frecuencia: number
  valor: number
  r: number
  f: number
  m: number
  segmento: RfmSegment
}
export const RFM_SEGMENTS = ['Campeones', 'Leales', 'Potenciales', 'En riesgo', 'Dormidos'] as const
export type RfmSegment = (typeof RFM_SEGMENTS)[number]

/** Puntaje 1 a 3 por terciles (3 es mejor). Con pocos clientes los terciles son más estables que quintiles. */
function tercile(values: number[], v: number, higherIsBetter: boolean): number {
  const sorted = [...values].sort((a, b) => a - b)
  const below = sorted.filter((x) => x < v).length
  const pos = (below + sorted.filter((x) => x === v).length / 2) / sorted.length
  const s = pos < 1 / 3 ? 1 : pos < 2 / 3 ? 2 : 3
  return higherIsBetter ? s : 4 - s
}

export function segmentOf(r: number, f: number, m: number): RfmSegment {
  if (r === 3 && f >= 2 && m >= 2) return 'Campeones'
  if (r >= 2 && f >= 2) return 'Leales'
  if (r >= 2) return 'Potenciales'
  if (f >= 2 || m >= 2) return 'En riesgo'
  return 'Dormidos'
}

/** Recencia (días desde la última compra), frecuencia (compras) y valor (suma) por cliente, con segmento. */
export function rfm(purchases: Purchase[], now: Date): RfmRow[] {
  const by = new Map<string, Purchase[]>()
  for (const p of purchases) by.set(p.customerId, [...(by.get(p.customerId) ?? []), p])
  const base = [...by.entries()].map(([customerId, ps]) => ({
    customerId,
    recenciaDias: Math.max(0, Math.floor((now.getTime() - Math.max(...ps.map((p) => p.date.getTime()))) / 86_400_000)),
    frecuencia: ps.length,
    valor: Math.round(ps.reduce((s, p) => s + p.value, 0)),
  }))
  const R = base.map((b) => b.recenciaDias)
  const F = base.map((b) => b.frecuencia)
  const M = base.map((b) => b.valor)
  return base
    .map((b) => {
      const r = tercile(R, b.recenciaDias, false)
      const f = tercile(F, b.frecuencia, true)
      const m = tercile(M, b.valor, true)
      return { ...b, r, f, m, segmento: segmentOf(r, f, m) }
    })
    .sort((a, b) => b.valor - a.valor)
}

// ───────────── Precio: segmento + oferta ─────────────

export interface Offer { codigo: string; nombre: string; descuentoPct: number; desde: string; hasta: string }

/** La oferta está vigente entre las fechas desde y hasta (ambas incluidas, hora de Colombia). */
export function offerActive(o: Offer | null, now: Date): boolean {
  if (!o || !(o.descuentoPct > 0)) return false
  const start = new Date(`${o.desde}T00:00:00-05:00`).getTime()
  const end = new Date(`${o.hasta}T23:59:59.999-05:00`).getTime()
  return Number.isFinite(start) && Number.isFinite(end) && now.getTime() >= start && now.getTime() <= end
}

export interface AutoDiscount { pct: number; solicitado: number; limitadoPorMargen: boolean; partes: { segmento: number; oferta: number } }

/**
 * Descuento automático de la cotización pública: regla del segmento + oferta vigente.
 * Nunca supera el descuento máximo que respeta el margen mínimo; sin costo conocido no hay descuento.
 */
export function autoDiscount(i: { listPrice: number; cost: number | null; minMarginPct: number; segmentPct: number; offerPct: number }): AutoDiscount {
  const solicitado = round2(Math.max(0, i.segmentPct) + Math.max(0, i.offerPct))
  const max = maxDiscountPct(i.listPrice, i.cost, i.minMarginPct)
  const pct = Math.min(solicitado, max)
  return { pct, solicitado, limitadoPorMargen: pct < solicitado, partes: { segmento: i.segmentPct, oferta: i.offerPct } }
}

export interface MarginLimit { sku: string; maxPct: number }

/**
 * Referencias en las que un descuento total (segmento + oferta) supera lo que permite el margen mínimo.
 * No bloquea el cambio: la cotización limita el descuento sola; sirve para avisar a quien lo configura.
 */
export function marginLimits(products: { sku: string; listPrice: number; cost: number | null }[], totalPct: number, minMarginPct: number): MarginLimit[] {
  if (!(totalPct > 0)) return []
  return products
    .filter((p) => p.cost !== null)
    .map((p) => ({ sku: p.sku, maxPct: maxDiscountPct(p.listPrice, p.cost, minMarginPct) }))
    .filter((p) => p.maxPct < totalPct)
}

/** Texto corto del aviso de margen para la respuesta de la API. */
export function marginWarning(limits: MarginLimit[], totalPct: number, minMarginPct: number): string | null {
  if (!limits.length) return null
  const lista = limits.slice(0, 4).map((l) => `${l.sku} (máx. ${l.maxPct.toLocaleString('es-CO')} %)`).join(', ')
  return `Atención: con hasta ${totalPct.toLocaleString('es-CO')} % en total (segmento + oferta), el margen mínimo de ${minMarginPct} % limita el descuento en ${limits.length} referencia(s): ${lista}${limits.length > 4 ? ', entre otras' : ''}. En esas se aplica el máximo permitido.`
}

// ───────────── Recordatorios A/B ─────────────

export const MAX_RECORDATORIOS = 2

/** Versión A o B fija por cotización (número par → A, impar → B), para comparar conversión. */
export function abVersion(quotationNumber: string): 'A' | 'B' {
  const n = Number(/(\d+)\s*$/.exec(quotationNumber)?.[1] ?? 0)
  return n % 2 === 0 ? 'A' : 'B'
}

export const FOLLOW_STATUSES = ['ENVIADA', 'EN_SEGUIMIENTO', 'COTIZADA'] as const

export interface ReminderCandidate {
  status: string
  sentAt: Date | null
  validUntil: Date | null
  seguimientoAutorizado: boolean
  dadoDeBaja: boolean
  enviados: Date[]
}

/** Decide si corresponde enviar un recordatorio ahora. Devuelve el número (1 o 2) o el motivo para no enviar. */
export function reminderDue(c: ReminderCandidate, now: Date, plazoMin: number): { enviar: true; numero: number } | { enviar: false; motivo: string } {
  if (!c.seguimientoAutorizado) return { enviar: false, motivo: 'sin autorización de seguimiento' }
  if (c.dadoDeBaja) return { enviar: false, motivo: 'el cliente se dio de baja' }
  if (!(FOLLOW_STATUSES as readonly string[]).includes(c.status)) return { enviar: false, motivo: 'la cotización ya no está abierta' }
  if (c.validUntil && c.validUntil.getTime() < now.getTime()) return { enviar: false, motivo: 'la cotización venció' }
  if (c.enviados.length >= MAX_RECORDATORIOS) return { enviar: false, motivo: 'ya recibió el máximo de 2 recordatorios' }
  const desde = c.enviados.length ? Math.max(...c.enviados.map((d) => d.getTime())) : c.sentAt?.getTime()
  if (!desde) return { enviar: false, motivo: 'la cotización no tiene fecha de envío' }
  if (now.getTime() - desde < plazoMin * 60_000) return { enviar: false, motivo: 'aún no se cumple el plazo' }
  return { enviar: true, numero: c.enviados.length + 1 }
}

export const PLANTILLAS_DEFECTO = {
  A: 'Hola {nombre}. Le recordamos su cotización {cotizacion} de {producto} por {total}, vigente hasta {vigencia}. Si desea confirmarla, responda este mensaje y la alistamos.',
  B: '{nombre}, la cotización {cotizacion} de {producto} ({total}) sigue disponible hasta el {vigencia}. ¿Le ayudamos a cerrarla hoy?',
}

/** Rellena una plantilla con los datos de la cotización. Las llaves desconocidas quedan como están. */
export function fillTemplate(tpl: string, data: Record<string, string>): string {
  return tpl.replace(/\{(\w+)\}/g, (m, k: string) => (k in data ? data[k] : m))
}
