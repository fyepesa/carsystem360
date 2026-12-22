// Reglas puras de la solicitud pública con varios productos (sin red ni base de datos, para Vitest):
// unir líneas repetidas, separar lo que se cotiza solo (hay existencias) de lo que va al asesor,
// y armar el detalle de líneas que usa el correo de Make.

export const MAX_LINEAS = 10
export const MAX_CANTIDAD = 50

export interface RequestLine { sku: string; cantidad: number }

/** Une las referencias repetidas sumando cantidades y conserva el orden en que se agregaron. */
export function mergeLines(lines: RequestLine[]): RequestLine[] {
  const out = new Map<string, number>()
  for (const l of lines) out.set(l.sku, (out.get(l.sku) ?? 0) + l.cantidad)
  return [...out.entries()].map(([sku, cantidad]) => ({ sku, cantidad }))
}

export interface StockInfo { sku: string; disponible: number }

/** Separa las líneas con existencias suficientes (cotización automática) de las que debe atender un asesor. */
export function splitByStock<T extends RequestLine>(lines: T[], stock: Map<string, number>): { auto: T[]; asesor: (T & { disponible: number })[] } {
  const auto: T[] = []
  const asesor: (T & { disponible: number })[] = []
  for (const l of lines) {
    const disponible = Math.max(0, stock.get(l.sku) ?? 0)
    if (disponible >= l.cantidad) auto.push(l)
    else asesor.push({ ...l, disponible })
  }
  return { auto, asesor }
}

/** "2 × FR-101 + 1 × EL-402": así queda la solicitud en la bandeja del asesor. */
export function linesSummary(lines: RequestLine[]): string {
  return lines.map((l) => `${l.cantidad} × ${l.sku}`).join(' + ')
}

export interface QuotedLine { sku: string; producto: string; cantidad: number; precioUnitario: number; descuentoPct: number; totalLinea: number }

const cop = (n: number) => `$${Math.round(n).toLocaleString('es-CO')}`
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** Detalle en texto plano (una línea por producto) para el cuerpo del correo. */
export function detailText(lines: QuotedLine[]): string {
  return lines
    .map((l) => `${l.cantidad} × ${l.sku} ${l.producto}: ${cop(l.precioUnitario)} c/u${l.descuentoPct > 0 ? ` (−${l.descuentoPct.toLocaleString('es-CO')} %)` : ''} = ${cop(l.totalLinea)}`)
    .join('\n')
}

/** Detalle como tabla HTML para el módulo de correo de Make (contenido tipo HTML). */
export function detailHtml(lines: QuotedLine[]): string {
  const th = 'style="text-align:left;padding:4px 8px;border-bottom:1px solid #ccc"'
  const td = 'style="padding:4px 8px;border-bottom:1px solid #eee"'
  const rows = lines.map((l) => `<tr><td ${td}>${esc(l.sku)}</td><td ${td}>${esc(l.producto)}</td><td ${td}>${l.cantidad}</td><td ${td}>${cop(l.precioUnitario)}</td><td ${td}>${l.descuentoPct > 0 ? `${l.descuentoPct.toLocaleString('es-CO')} %` : '—'}</td><td ${td}>${cop(l.totalLinea)}</td></tr>`).join('')
  return `<table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px"><thead><tr><th ${th}>Ref.</th><th ${th}>Producto</th><th ${th}>Cant.</th><th ${th}>Precio</th><th ${th}>Desc.</th><th ${th}>Total</th></tr></thead><tbody>${rows}</tbody></table>`
}

/**
 * Ficha de cliente que corresponde a una solicitud pública. El correo es lo único que el solicitante puede demostrar
 * (allí recibe la respuesta); el teléfono solo vincula fichas que aún no tienen correo.
 */
export function matchPublicCustomer<T extends { email: string | null }>(candidates: T[], correo: string): T | null {
  const target = correo.trim().toLowerCase()
  return candidates.find((c) => c.email?.trim().toLowerCase() === target) ?? candidates.find((c) => !c.email?.trim()) ?? null
}
