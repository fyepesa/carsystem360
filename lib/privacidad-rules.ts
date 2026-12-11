// Reglas puras de protección de datos personales (Ley 1581 de 2012 y Decreto 1377 de 2013, compilado en el
// Decreto 1074 de 2015). Sin red ni base de datos: se prueban con Vitest (tests/privacidad.test.ts).
//
// - Versión vigente de la política de tratamiento (cada autorización guarda la versión que aceptó el titular).
// - Días hábiles en Colombia (festivos de la Ley 51 de 1983 y los que dependen de la Pascua).
// - Plazos legales de consultas (art. 14) y reclamos (art. 15) con sus prórrogas.
// - Estado vigente de cada finalidad a partir del historial de autorizaciones.

// ───────────── Política de tratamiento ─────────────

/** Cambie la versión y la fecha cada vez que cambie el texto de la política (las autorizaciones guardan la versión). */
export const POLITICA_VERSION = '1.0'
export const POLITICA_VIGENCIA = '2026-12-11'

// ───────────── Finalidades y estados ─────────────

export const PROPOSITOS = {
  TRATAMIENTO: 'Tratamiento para cotizaciones, pedidos y atención',
  SEGUIMIENTO: 'Seguimiento comercial de cotizaciones',
  PROMOCIONES: 'Ofertas y promociones por correo',
} as const
export type Proposito = keyof typeof PROPOSITOS

export const ESTADOS_AUTORIZACION = { OTORGADA: 'Otorgada', NEGADA: 'No otorgada', REVOCADA: 'Revocada' } as const
export type EstadoConsentimiento = keyof typeof ESTADOS_AUTORIZACION

/** Finalidad de commPreferences (e-mail marketing) → propósito del registro de autorizaciones. */
export const PROPOSITO_DE_FINALIDAD = { seguimiento: 'SEGUIMIENTO', promociones: 'PROMOCIONES' } as const satisfies Record<string, Proposito>

export interface RegistroAutorizacion {
  purpose: string
  status: string
  createdAt: Date
}

/** Último estado de cada finalidad (el registro más reciente manda). Finalidad sin registros: no aparece. */
export function estadoVigente(registros: RegistroAutorizacion[]): Partial<Record<Proposito, EstadoConsentimiento>> {
  const out: Partial<Record<Proposito, { status: EstadoConsentimiento; at: number }>> = {}
  for (const r of registros) {
    if (!(r.purpose in PROPOSITOS) || !(r.status in ESTADOS_AUTORIZACION)) continue
    const p = r.purpose as Proposito
    const t = r.createdAt.getTime()
    if (!out[p] || t >= out[p]!.at) out[p] = { status: r.status as EstadoConsentimiento, at: t }
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v!.status])) as Partial<Record<Proposito, EstadoConsentimiento>>
}

// ───────────── Días hábiles en Colombia ─────────────

const DAY = 86_400_000

/** Domingo de Pascua (algoritmo de Meeus/Jones/Butcher), en UTC. */
export function easterSunday(year: number): Date {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return new Date(Date.UTC(year, month - 1, day))
}

const ymd = (d: Date) => d.toISOString().slice(0, 10)
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d))
/** Ley 51 de 1983 (Ley Emiliani): el festivo que no cae en lunes se traslada al lunes siguiente. */
const nextMonday = (d: Date) => {
  const dow = d.getUTCDay()
  return dow === 1 ? d : new Date(d.getTime() + (((8 - dow) % 7) * DAY))
}

const holidayCache = new Map<number, Set<string>>()

/** Festivos nacionales de Colombia de un año, como AAAA-MM-DD. */
export function colombianHolidays(year: number): Set<string> {
  const cached = holidayCache.get(year)
  if (cached) return cached
  const easter = easterSunday(year)
  const plus = (n: number) => new Date(easter.getTime() + n * DAY)
  const days = [
    // Fijos
    utc(year, 1, 1), utc(year, 5, 1), utc(year, 7, 20), utc(year, 8, 7), utc(year, 12, 8), utc(year, 12, 25),
    // Trasladables al lunes
    ...[[1, 6], [3, 19], [6, 29], [8, 15], [10, 12], [11, 1], [11, 11]].map(([m, d]) => nextMonday(utc(year, m, d))),
    // Dependientes de la Pascua
    plus(-3), // Jueves Santo
    plus(-2), // Viernes Santo
    plus(43), // Ascensión del Señor (lunes)
    plus(64), // Corpus Christi (lunes)
    plus(71), // Sagrado Corazón (lunes)
  ]
  const set = new Set(days.map(ymd))
  holidayCache.set(year, set)
  return set
}

/** Fecha calendario en Colombia (UTC−5, sin horario de verano) de un instante. */
export function bogotaDate(d: Date): Date {
  const local = new Date(d.getTime() - 5 * 3_600_000)
  return utc(local.getUTCFullYear(), local.getUTCMonth() + 1, local.getUTCDate())
}

export function isBusinessDay(day: Date): boolean {
  const dow = day.getUTCDay()
  if (dow === 0 || dow === 6) return false
  return !colombianHolidays(day.getUTCFullYear()).has(ymd(day))
}

/**
 * Suma n días hábiles. Se cuenta desde el día siguiente a `desde` (fecha en Colombia) y el resultado es el
 * último día del plazo, a las 23:59:59 de Colombia (04:59:59 UTC del día siguiente).
 */
export function addBusinessDays(desde: Date, n: number): Date {
  let day = bogotaDate(desde)
  let count = 0
  while (count < n) {
    day = new Date(day.getTime() + DAY)
    if (isBusinessDay(day)) count++
  }
  return new Date(day.getTime() + DAY + 5 * 3_600_000 - 1000)
}

/** Días hábiles que faltan hasta el vencimiento (0 = vence hoy; negativo = vencido hace n días hábiles). */
export function businessDaysLeft(ahora: Date, vence: Date): number {
  const hoy = bogotaDate(ahora).getTime()
  const fin = bogotaDate(vence).getTime()
  if (fin === hoy) return 0
  const step = fin > hoy ? DAY : -DAY
  let n = 0
  for (let t = hoy + step; step > 0 ? t <= fin : t >= fin; t += step) if (isBusinessDay(new Date(t))) n += step > 0 ? 1 : -1
  return fin > hoy ? n : Math.min(-1, n)
}

// ───────────── Solicitudes de titulares ─────────────

export const TIPOS_SOLICITUD = {
  CONSULTA: 'Consulta: conocer qué datos tenemos y cómo los usamos',
  ACTUALIZACION: 'Reclamo: actualizar datos',
  RECTIFICACION: 'Reclamo: corregir datos',
  SUPRESION: 'Reclamo: suprimir (borrar) datos',
  REVOCATORIA: 'Reclamo: revocar una autorización',
  PRUEBA: 'Consulta: copia de la autorización otorgada',
  INFRACCION: 'Reclamo: presunto incumplimiento de la ley',
} as const
export type TipoSolicitud = keyof typeof TIPOS_SOLICITUD

/** Consulta (art. 14) o reclamo (art. 15). */
export function claseDe(tipo: TipoSolicitud): 'CONSULTA' | 'RECLAMO' {
  return tipo === 'CONSULTA' || tipo === 'PRUEBA' ? 'CONSULTA' : 'RECLAMO'
}

export const PLAZOS = {
  CONSULTA: { dias: 10, prorroga: 5 }, // Ley 1581, art. 14
  RECLAMO: { dias: 15, prorroga: 8 }, // Ley 1581, art. 15
} as const
/** Días hábiles para pedir al titular que complete un reclamo incompleto (art. 15). */
export const DIAS_REQUERIR_COMPLETAR = 5
/** Meses sin respuesta del titular tras el requerimiento para entender que desistió (art. 15). */
export const MESES_DESISTIMIENTO = 2
/** Días hábiles para incluir la leyenda «reclamo en trámite» (art. 15). */
export const DIAS_LEYENDA = 2

export const ESTADOS_SOLICITUD = {
  RECIBIDA: 'Recibida',
  INCOMPLETA: 'Esperando información del titular',
  PRORROGADA: 'Prorrogada',
  RESPONDIDA: 'Respondida',
  DESISTIDA: 'Desistida',
} as const
export type EstadoSolicitud = keyof typeof ESTADOS_SOLICITUD
export const ABIERTAS: EstadoSolicitud[] = ['RECIBIDA', 'INCOMPLETA', 'PRORROGADA']

/** Vencimiento legal desde el inicio del término (radicación o fecha en que el reclamo quedó completo). */
export function vencimiento(tipo: TipoSolicitud, inicio: Date, prorrogada = false): Date {
  const p = PLAZOS[claseDe(tipo)]
  return addBusinessDays(inicio, p.dias + (prorrogada ? p.prorroga : 0))
}

/** Fecha en que un reclamo incompleto se entiende desistido (2 meses desde el requerimiento). */
export function fechaDesistimiento(requerido: Date): Date {
  const d = new Date(requerido)
  d.setUTCMonth(d.getUTCMonth() + MESES_DESISTIMIENTO)
  return d
}

export type Semaforo = 'vencida' | 'hoy' | 'proxima' | 'a_tiempo' | 'cerrada' | 'pausada'

export function semaforo(s: { status: string; dueAt: Date | null }, ahora = new Date()): Semaforo {
  if (!ABIERTAS.includes(s.status as EstadoSolicitud)) return 'cerrada'
  if (s.status === 'INCOMPLETA' || !s.dueAt) return 'pausada'
  const left = businessDaysLeft(ahora, s.dueAt)
  if (left < 0) return 'vencida'
  if (left === 0) return 'hoy'
  if (left <= 3) return 'proxima'
  return 'a_tiempo'
}

// ───────────── Supresión ─────────────

export interface Vinculos {
  pedidos: number
  facturas: number
  pagos: number
}

/**
 * La supresión no procede mientras exista un deber legal o contractual de conservar los datos (Ley 1581, art. 9
 * parágrafo y Decreto 1377, art. 9; Corte Constitucional C-748 de 2011). Los pedidos y facturas son soporte
 * contable y se conservan 10 años (Código de Comercio art. 60, Ley 962 de 2005 art. 28).
 */
export function modoSupresion(v: Vinculos): 'ANONIMIZAR' | 'BLOQUEAR' {
  return v.pedidos > 0 || v.facturas > 0 || v.pagos > 0 ? 'BLOQUEAR' : 'ANONIMIZAR'
}

// ───────────── Validaciones ─────────────

export const DOCUMENTOS_TITULAR = ['CC', 'CE', 'NIT', 'PAS', 'TI', 'PPT'] as const
export const RELACIONES = { TITULAR: 'Soy el titular', CAUSAHABIENTE: 'Causahabiente (heredero)', APODERADO: 'Apoderado o representante' } as const
export const CANALES_SOLICITUD = ['Formulario web', 'Correo electrónico', 'Presencial', 'Teléfono', 'WhatsApp', 'Carta física'] as const

/** Enmascara un documento para mostrarlo (1234567890 → ******7890). */
export function maskDoc(doc: string | null | undefined): string {
  const d = (doc ?? '').replace(/\s/g, '')
  if (d.length <= 4) return d
  return `${'*'.repeat(d.length - 4)}${d.slice(-4)}`
}
