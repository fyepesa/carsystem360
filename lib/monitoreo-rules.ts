// Reglas puras del monitoreo de errores y del reporte de respaldos (sin base de datos, se prueban con Vitest).
import { createHash } from 'node:crypto'

/** Errores guardados por minuto como máximo: una avalancha no debe llenar la bitácora ni la base. */
export const MAX_ERRORES_POR_MINUTO = 30
/** Días que se conservan los errores registrados. */
export const RETENCION_ERRORES_DIAS = 30
/** Horas sin un respaldo correcto antes de considerarlo vencido. */
export const RESPALDO_VENCIDO_HORAS = 36

/**
 * Quita del mensaje lo que no debe quedar en la bitácora ni viajar por correo: credenciales de conexión,
 * tokens, correos, teléfonos y documentos (Ley 1581). Deja una sola línea de máximo 300 caracteres.
 */
export function sanitizarMensaje(texto: unknown): string {
  const base = texto instanceof Error ? `${texto.name}: ${texto.message}` : String(texto ?? 'Error desconocido')
  return base
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s'"]*@[^\s'"]+/gi, '[conexión]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [oculto]')
    .replace(/\b(re|sk|pk|rk)_[A-Za-z0-9_-]{8,}/g, '[clave]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[correo]')
    .replace(/\b\d[\d .-]{6,}\d\b/g, '[número]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300)
}

/** Huella corta para agrupar errores iguales: origen + mensaje sin números ni identificadores variables. */
export function firmaError(origen: string, mensaje: string): string {
  const normal = mensaje.replace(/\b(c[a-z0-9]{20,}|[0-9a-f]{8}-[0-9a-f-]{27,})\b/gi, '<id>').replace(/\d+/g, '#')
  return createHash('sha256').update(`${origen}|${normal}`).digest('hex').slice(0, 12)
}

export interface ErrorRegistrado {
  firma: string
  origen: string
  mensaje: string
  ruta?: string | null
  fecha: Date
}

export interface GrupoError {
  firma: string
  origen: string
  mensaje: string
  rutas: string[]
  veces: number
  primera: Date
  ultima: Date
}

/** Agrupa por firma, del más frecuente al menos frecuente (y el más reciente primero en caso de empate). */
export function agruparErrores(errores: ErrorRegistrado[]): GrupoError[] {
  const mapa = new Map<string, GrupoError>()
  for (const e of errores) {
    const g = mapa.get(e.firma)
    if (!g) {
      mapa.set(e.firma, { firma: e.firma, origen: e.origen, mensaje: e.mensaje, rutas: e.ruta ? [e.ruta] : [], veces: 1, primera: e.fecha, ultima: e.fecha })
      continue
    }
    g.veces++
    if (e.fecha < g.primera) g.primera = e.fecha
    if (e.fecha > g.ultima) { g.ultima = e.fecha; g.mensaje = e.mensaje }
    if (e.ruta && !g.rutas.includes(e.ruta) && g.rutas.length < 5) g.rutas.push(e.ruta)
  }
  return [...mapa.values()].sort((a, b) => b.veces - a.veces || b.ultima.getTime() - a.ultima.getTime())
}

/** Desde cuándo revisar: el último aviso enviado, pero nunca más de 24 h atrás. */
export function inicioRevision(ultimoAviso: Date | null, ahora = new Date()): Date {
  const limite = new Date(ahora.getTime() - 24 * 3_600_000)
  return ultimoAviso && ultimoAviso > limite ? ultimoAviso : limite
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string)
const hora = (d: Date) => d.toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' })

/** Correo de alerta con los grupos de errores nuevos (máximo 10 grupos). */
export function correoAlertaErrores(grupos: GrupoError[], total: number, enlace: string) {
  const top = grupos.slice(0, 10)
  const asunto = `CarSystem360: ${total} error${total === 1 ? '' : 'es'} en el servidor`
  const filas = top
    .map((g) => `<tr><td style="padding:6px;border-bottom:1px solid #eee"><b>${g.veces}×</b></td><td style="padding:6px;border-bottom:1px solid #eee">${esc(g.origen)}<br><span style="color:#555">${esc(g.mensaje)}</span>${g.rutas.length ? `<br><code>${esc(g.rutas.join(', '))}</code>` : ''}</td><td style="padding:6px;border-bottom:1px solid #eee;white-space:nowrap">${hora(g.ultima)}</td></tr>`)
    .join('')
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1b2a41"><p>Se registraron <b>${total}</b> error(es) del servidor en ${grupos.length} grupo(s) desde el último aviso.</p><table style="border-collapse:collapse;width:100%"><tr><th align="left">Veces</th><th align="left">Origen y mensaje</th><th align="left">Último</th></tr>${filas}</table><p><a href="${esc(enlace)}">Ver el monitoreo en CarSystem360</a></p><p style="color:#777;font-size:12px">Aviso automático, uno por hora como máximo. Los mensajes se guardan sin datos personales.</p></div>`
  const texto = [`Se registraron ${total} error(es) del servidor en ${grupos.length} grupo(s).`, ...top.map((g) => `- ${g.veces}× ${g.origen}: ${g.mensaje}${g.rutas.length ? ` (${g.rutas.join(', ')})` : ''}`), `Detalle: ${enlace}`].join('\n')
  return { asunto, html, texto }
}

export interface ReporteRespaldo {
  estado: 'OK' | 'FALLIDO'
  tablas?: number
  filas?: number
  tamanoBytes?: number
  duracionSeg?: number
  detalle?: string
  ejecucion?: string
}

/** Estado del último respaldo para el tablero: al día, vencido, fallido o sin datos. */
export function estadoRespaldo(ultimo: { estado: string; fecha: Date } | null, ahora = new Date()): 'AL_DIA' | 'VENCIDO' | 'FALLIDO' | 'SIN_DATOS' {
  if (!ultimo) return 'SIN_DATOS'
  if (ultimo.estado !== 'OK') return 'FALLIDO'
  return ahora.getTime() - ultimo.fecha.getTime() > RESPALDO_VENCIDO_HORAS * 3_600_000 ? 'VENCIDO' : 'AL_DIA'
}
