// Plantillas de los correos que antes armaba Make (reglas puras, sin red ni base de datos, para Vitest).
// Una columna, estilos en línea, compatibles con Gmail y Outlook; siempre en HTML y texto plano.
import { formatCOP } from '@/lib/format'
import { detailHtml, detailText, type QuotedLine } from '@/lib/request-rules'
import type { Mensaje } from '@/lib/email'

export const REMITENTE = 'Carsystem Repuestos S.A.S.'

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const parrafos = (t: string) => t.split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px">${esc(p).replace(/\n/g, '<br>')}</p>`).join('')

const EMAIL_RE = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/i

/** "a@x.co, b@y.co; c@z.co" → lista sin repetidos ni direcciones inválidas (máximo 10). */
export function parseRecipients(v: string): string[] {
  const out = new Set<string>()
  for (const p of v.split(/[,;\s]+/)) {
    const e = p.trim().toLowerCase()
    if (EMAIL_RE.test(e)) out.add(e)
  }
  return [...out].slice(0, 10)
}

/** Valida el parámetro correo.asesores / correo.marketing. */
export function recipientsError(v: string): string | null {
  const parts = v.split(/[,;\s]+/).filter(Boolean)
  if (!parts.length) return 'Escriba al menos un correo.'
  const malos = parts.filter((p) => !EMAIL_RE.test(p.trim()))
  if (malos.length) return `Correo inválido: ${malos.join(', ')}.`
  if (parts.length > 10) return 'Máximo 10 correos.'
  return null
}

/** Marco común: encabezado de marca, cuerpo y pie. */
export function layout(cuerpoHtml: string, pieHtml: string): string {
  return `<!doctype html><html lang="es"><body style="margin:0;background:#f3f5f9;font-family:Arial,Helvetica,sans-serif;color:#1e293b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f5f9;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:10px;overflow:hidden">
<tr><td style="background:#1e3a5f;padding:18px 24px;color:#ffffff;font-size:18px;font-weight:bold">CARSYSTEM <span style="color:#f97316">360°</span></td></tr>
<tr><td style="padding:24px;font-size:15px;line-height:1.5">${cuerpoHtml}</td></tr>
<tr><td style="padding:16px 24px;background:#f8fafc;font-size:12px;color:#64748b;line-height:1.5">${pieHtml}</td></tr>
</table></td></tr></table></body></html>`
}

const boton = (url: string, texto: string) =>
  `<p style="margin:22px 0 6px"><a href="${esc(url)}" style="background:#f97316;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:bold;display:inline-block">${esc(texto)}</a></p>`

const PIE_TRANSACCIONAL = `${REMITENTE} · Este correo responde a una solicitud suya; no es publicitario.`

// ───────────── Cotización automática ─────────────

export interface CotizacionCorreo {
  cotizacion: string
  para: string
  cliente: string
  canal: string
  lineas: QuotedLine[]
  subtotal: number
  descuento: number
  iva: number
  total: number
  vigenteHasta?: string | null
  oferta?: string | null
  pendientesAsesor?: { solicitud: string; detalle: string } | null
  enlace: string
}

export function cotizacionEmail(c: CotizacionCorreo): Mensaje {
  const nombre = c.cliente.split(' ')[0]
  const vig = c.vigenteHasta ? `Precios válidos hasta el ${c.vigenteHasta}.` : ''
  const totales: [string, number][] = [['Subtotal', c.subtotal], ...(c.descuento > 0 ? [['Descuento', -c.descuento] as [string, number]] : []), ['IVA', c.iva], ['Total', c.total]]
  const pend = c.pendientesAsesor
    ? `Las referencias sin existencias (${c.pendientesAsesor.detalle}) quedaron en la solicitud ${c.pendientesAsesor.solicitud}; un asesor le responderá por ${c.canal}.`
    : ''
  const texto = [
    `Hola ${nombre}:`, '', `Esta es su cotización ${c.cotizacion}.`, '', detailText(c.lineas), '',
    ...totales.map(([k, v]) => `${k}: ${formatCOP(v)}`),
    c.oferta ? `Oferta aplicada: ${c.oferta}` : '', vig, pend, '', `Para confirmar el pedido responda este correo o escríbanos por ${c.canal}.`,
    `Ver catálogo: ${c.enlace}`, '', '—', PIE_TRANSACCIONAL,
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n')
  const filas = totales.map(([k, v]) => `<tr><td style="padding:2px 8px;color:#64748b">${k}</td><td style="padding:2px 8px;text-align:right;${k === 'Total' ? 'font-weight:bold;font-size:16px' : ''}">${formatCOP(v)}</td></tr>`).join('')
  const html = layout(
    `<p style="margin:0 0 14px">Hola ${esc(nombre)}:</p><p style="margin:0 0 14px">Esta es su cotización <strong>${esc(c.cotizacion)}</strong>.</p>
${detailHtml(c.lineas)}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:14px 0 0 auto;font-size:14px">${filas}</table>
${c.oferta ? `<p style="margin:14px 0 0">Oferta aplicada: <strong>${esc(c.oferta)}</strong></p>` : ''}
${vig ? `<p style="margin:8px 0 0;color:#64748b">${esc(vig)}</p>` : ''}
${pend ? `<p style="margin:14px 0 0;padding:10px;background:#fff7ed;border-radius:6px">${esc(pend)}</p>` : ''}
<p style="margin:18px 0 0">Para confirmar el pedido responda este correo o escríbanos por ${esc(c.canal)}.</p>${boton(c.enlace, 'Ver catálogo')}`,
    esc(PIE_TRANSACCIONAL),
  )
  return { para: c.para, asunto: `Su cotización ${c.cotizacion} · Carsystem 360`, html, texto }
}

// ───────────── Respuesta del asesor ─────────────

export function respuestaAsesorEmail(r: { solicitud: string; para: string; cliente: string; mensaje: string; asunto: string }): Mensaje {
  const texto = `${r.mensaje}\n\nSolicitud: ${r.solicitud}\n\n—\n${PIE_TRANSACCIONAL}`
  const html = layout(`${parrafos(r.mensaje)}<p style="margin:14px 0 0;color:#64748b;font-size:13px">Solicitud ${esc(r.solicitud)}</p>`, esc(PIE_TRANSACCIONAL))
  return { para: r.para, asunto: r.asunto, html, texto }
}

// ───────────── Recordatorio de cotización (seguimiento comercial) ─────────────

export function recordatorioEmail(r: { para: string; asunto: string; mensaje: string; enlaceBaja: string; enlace: string; cliente?: string }): Mensaje {
  const pie = `Recibe este recordatorio porque autorizó a ${REMITENTE} a hacer seguimiento a sus cotizaciones (Ley 1581 de 2012).`
  const texto = `${r.mensaje}\n\nVer catálogo: ${r.enlace}\n\n—\n${pie}\nSi no desea más recordatorios: ${r.enlaceBaja}`
  const html = layout(
    `${parrafos(r.mensaje)}${boton(r.enlace, 'Ver catálogo')}`,
    `${esc(pie)}<br><a href="${esc(r.enlaceBaja)}" style="color:#64748b">No deseo recibir más recordatorios</a>`,
  )
  return { para: r.para, asunto: r.asunto, html, texto, bajaUrl: oneClickUrl(r.enlaceBaja), cliente: r.cliente }
}

// ───────────── Contraseña ─────────────

export function claveEmail(c: { para: string; nombre: string; enlace: string; vigencia: string; porAdministrador: boolean }): Mensaje {
  const motivo = c.porAdministrador
    ? 'El administrador de su empresa generó este enlace para que defina su contraseña de CarSystem 360.'
    : 'Recibimos una solicitud para restablecer su contraseña de CarSystem 360.'
  const mensaje = `Hola ${c.nombre.split(' ')[0] || ''}:`.replace(' :', ':') + `\n\n${motivo} El enlace sirve una sola vez y vence en ${c.vigencia}.`
  const cierre = 'Si no lo esperaba, ignore este correo: su contraseña actual sigue funcionando.'
  return {
    para: c.para, asunto: 'Defina su contraseña de CarSystem 360',
    texto: `${mensaje}\n\nDefinir contraseña: ${c.enlace}\n\n${cierre}`,
    html: layout(`${parrafos(mensaje)}${boton(c.enlace, 'Definir contraseña')}`, esc(cierre)),
  }
}

// ───────────── Avisos internos ─────────────

export function avisoInternoEmail(a: { para: string[]; asunto: string; mensaje: string; enlace: string; boton: string }): Mensaje {
  const pie = `Aviso automático de CarSystem 360 para el equipo de ${REMITENTE}.`
  return {
    para: a.para, asunto: a.asunto,
    texto: `${a.mensaje}\n\n${a.boton}: ${a.enlace}\n\n—\n${pie}`,
    html: layout(`${parrafos(a.mensaje)}${boton(a.enlace, a.boton)}`, esc(pie)),
  }
}

/** Enlace de la página /baja → endpoint que acepta la baja de un clic (POST del cliente de correo). */
export function oneClickUrl(enlaceBaja: string): string {
  return enlaceBaja.replace('/baja?', '/api/publico/baja?')
}
