// Reglas puras del e-mail marketing (sin red ni base de datos, probadas con Vitest):
// autorizaciones por finalidad guardadas en Customer.commPreferences, quién puede recibir promociones
// (Ley 1581 de 2012), plantilla del correo, filtros de segmento y métricas de cada envío.

// ───────────── Autorizaciones por finalidad ─────────────
// commPreferences guarda una cláusula por finalidad, separadas por «; », p. ej.:
//   «Seguimiento comercial: autorizado; Promociones por correo: autorizado (formulario web 2026-12-03)»
// Así la baja de promociones no borra la autorización de recordatorios, ni al revés.

export const FINALIDADES = {
  seguimiento: 'Seguimiento comercial',
  promociones: 'Promociones por correo',
} as const
export type Finalidad = keyof typeof FINALIDADES
export type EstadoAutorizacion = 'autorizado' | 'no autorizado' | 'retirado'

function clauses(prefs: string | null | undefined): string[] {
  return (prefs ?? '').split(';').map((s) => s.trim()).filter(Boolean)
}

/** Estado de la autorización de una finalidad, o null si nunca se registró. */
export function consentOf(prefs: string | null | undefined, f: Finalidad): EstadoAutorizacion | null {
  const label = FINALIDADES[f].toLowerCase()
  for (const c of clauses(prefs)) {
    const low = c.toLowerCase()
    if (!low.startsWith(`${label}:`)) continue
    const v = low.slice(label.length + 1).trim()
    if (v.startsWith('retirado')) return 'retirado'
    if (v.startsWith('no autorizado')) return 'no autorizado'
    if (v.startsWith('autorizado')) return 'autorizado'
  }
  return null
}

/** Devuelve commPreferences con la cláusula de la finalidad reemplazada (las demás se conservan). */
export function withConsent(prefs: string | null | undefined, f: Finalidad, estado: EstadoAutorizacion, nota?: string): string {
  const label = FINALIDADES[f]
  const rest = clauses(prefs).filter((c) => !c.toLowerCase().startsWith(`${label.toLowerCase()}:`))
  const clean = nota?.replace(/\s*[;\n\r]+\s*/g, ' ').trim()
  return [...rest, `${label}: ${estado}${clean ? ` (${clean})` : ''}`].join('; ').slice(0, 500)
}

/** Medios aceptados para registrar a mano una autorización (deben poder mostrarse si la SIC los pide). */
export const MEDIOS_AUTORIZACION = ['Formulario firmado', 'Llamada grabada', 'WhatsApp (mensaje guardado)', 'Correo del cliente', 'Mostrador (formato físico)'] as const

// ───────────── Quién puede recibir promociones ─────────────

export type EstadoEnvio = 'apto' | 'sin_correo' | 'correo_invalido' | 'sin_autorizacion' | 'dado_de_baja' | 'inactivo'

export const ESTADO_ENVIO_LABEL: Record<EstadoEnvio, string> = {
  apto: 'Autorizado',
  sin_autorizacion: 'Sin autorización',
  dado_de_baja: 'Se dio de baja',
  sin_correo: 'Sin correo',
  correo_invalido: 'Correo inválido',
  inactivo: 'Inactivo',
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i
export function validEmail(email: string | null | undefined): boolean {
  return !!email && email.length <= 120 && EMAIL_RE.test(email.trim())
}

export interface Destinatario {
  active: boolean
  email: string | null
  dataConsent: string
  commPreferences: string | null
}

/**
 * Solo recibe promociones quien autorizó esa finalidad de forma expresa (Ley 1581 de 2012, art. 9;
 * Decreto 1377 de 2013). La autorización de seguimiento de una cotización NO cubre promociones.
 */
export function promoStatus(c: Destinatario): EstadoEnvio {
  if (!c.active) return 'inactivo'
  if (!c.email?.trim()) return 'sin_correo'
  if (!validEmail(c.email)) return 'correo_invalido'
  const p = consentOf(c.commPreferences, 'promociones')
  if (p === 'retirado') return 'dado_de_baja'
  if (p !== 'autorizado' || c.dataConsent === 'No') return 'sin_autorizacion'
  return 'apto'
}

/** Nombre para {nombre}: pila del particular; en un taller, la del contacto o, si no hay, el nombre del taller. */
export function greetingName(tipo: string, nombre: string, contacto: string | null): string {
  const first = (s: string) => s.trim().split(/\s+/)[0] ?? ''
  if (tipo === 'TALLER') return contacto?.trim() ? first(contacto) : nombre.trim()
  return first(nombre) || nombre.trim()
}

// ───────────── Segmentos ─────────────

export interface FiltroSegmento {
  tipo?: 'TODOS' | 'TALLER' | 'PARTICULAR'
  rfm?: string // 'TODOS' o un segmento RFM
  ciudad?: string
}

export interface ClienteSegmentable { type: string; city: string | null; rfm: string | null }

export function matchesSegment(c: ClienteSegmentable, f: FiltroSegmento): boolean {
  if (f.tipo && f.tipo !== 'TODOS' && c.type !== f.tipo) return false
  if (f.rfm && f.rfm !== 'TODOS' && (c.rfm ?? 'Sin compras') !== f.rfm) return false
  if (f.ciudad && f.ciudad.trim() && (c.city ?? '').trim().toLowerCase() !== f.ciudad.trim().toLowerCase()) return false
  return true
}

export function describeSegment(f: FiltroSegmento): string {
  const partes = [
    f.tipo && f.tipo !== 'TODOS' ? (f.tipo === 'TALLER' ? 'Talleres' : 'Particulares') : 'Todos los tipos',
    f.rfm && f.rfm !== 'TODOS' ? `RFM: ${f.rfm}` : null,
    f.ciudad?.trim() ? `Ciudad: ${f.ciudad.trim()}` : null,
  ]
  return partes.filter(Boolean).join(' · ')
}

// ───────────── Plantilla del correo ─────────────

export const VARIABLES_CORREO = ['nombre', 'oferta', 'descuento', 'codigo', 'hasta', 'enlace'] as const

export const PLANTILLA_DEFECTO = {
  asunto: '{nombre}, {descuento} menos en repuestos hasta el {hasta}',
  mensaje:
    'Hola {nombre}:\n\nEn Carsystem Repuestos tenemos la {oferta}: {descuento} de descuento en las referencias del catálogo hasta el {hasta}.\n\nCotice en línea y reciba el precio en su correo en segundos. Si necesita ayuda para encontrar la referencia, responda este correo y un asesor le ayuda.',
}

export function fillVars(tpl: string, data: Record<string, string>): string {
  return tpl.replace(/\{(\w+)\}/g, (m, k: string) => (k in data ? data[k] : m))
}

/** Variables sin reemplazar (escritas mal o desconocidas); se avisan antes de enviar. */
export function unknownVars(tpl: string): string[] {
  const out = new Set<string>()
  for (const m of tpl.matchAll(/\{(\w+)\}/g)) if (!(VARIABLES_CORREO as readonly string[]).includes(m[1])) out.add(m[1])
  return [...out]
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface CorreoPromo {
  asunto: string
  mensaje: string
  enlace: string
  enlaceBaja: string
  boton?: string
  remitente?: string
}

/**
 * Arma el correo en texto y HTML sencillo (una columna, compatible con Gmail y Outlook).
 * Siempre incluye quién envía, por qué lo recibe y el enlace de baja.
 */
export function renderPromoEmail(c: CorreoPromo): { asunto: string; texto: string; html: string } {
  const remitente = c.remitente ?? 'Carsystem Repuestos S.A.S.'
  const boton = c.boton ?? 'Ver catálogo y cotizar'
  const pie = `Recibe este correo porque autorizó a ${remitente} a enviarle ofertas y promociones (Ley 1581 de 2012).`
  const texto = `${c.mensaje}\n\n${boton}: ${c.enlace}\n\n—\n${pie}\nSi no desea recibir más promociones: ${c.enlaceBaja}`
  const parrafos = c.mensaje.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, '<br>')}</p>`).join('')
  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#f3f5f9;font-family:Arial,Helvetica,sans-serif;color:#1e293b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f5f9;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:10px;overflow:hidden">
<tr><td style="background:#1e3a5f;padding:18px 24px;color:#ffffff;font-size:18px;font-weight:bold">CARSYSTEM <span style="color:#f97316">360°</span></td></tr>
<tr><td style="padding:24px;font-size:15px;line-height:1.5">${parrafos}
<p style="margin:22px 0 6px"><a href="${esc(c.enlace)}" style="background:#f97316;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold;display:inline-block">${esc(boton)}</a></p>
</td></tr>
<tr><td style="padding:16px 24px;background:#f8fafc;font-size:12px;color:#64748b;line-height:1.5">${esc(pie)}<br><a href="${esc(c.enlaceBaja)}" style="color:#64748b">No deseo recibir más promociones</a></td></tr>
</table></td></tr></table></body></html>`
  return { asunto: c.asunto, texto, html }
}

// ───────────── Métricas de un envío ─────────────

export interface MetricasEnvio { destinatarios: number; entregados: number; errores: number; clicsUnicos: number; solicitudes: number; ventas: number; valorVentas: number; bajas: number; rebotes?: number; quejas?: number }

export function envioRates(m: MetricasEnvio): { entrega: number | null; ctr: number | null; conversion: number | null; bajas: number | null } {
  const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null)
  return {
    entrega: pct(m.entregados, m.destinatarios),
    ctr: pct(m.clicsUnicos, m.entregados),
    conversion: pct(m.solicitudes, m.entregados),
    bajas: pct(m.bajas, m.entregados),
  }
}

/** Cuántos se pueden enviar hoy sin pasar el límite diario (protege la cuenta de Gmail de bloqueos). */
export function cupoDisponible(limiteDiario: number, enviadosHoy: number): number {
  return Math.max(0, limiteDiario - enviadosHoy)
}
