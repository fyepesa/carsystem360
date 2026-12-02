// Reglas de precio puras (sin base de datos) para poder probarlas con Vitest.
// El precio de venta SIEMPRE sale del catálogo; aquí solo se valida el descuento contra el margen mínimo.

export interface LinePriceInput {
  /** Precio de lista del catálogo (sin IVA). */
  listPrice: number
  /** Costo promedio del producto; null si no se conoce. */
  cost: number | null
  quantity: number
  /** Descuento solicitado en %, 0 a 100. */
  discountPct: number
  /** Margen mínimo sobre el precio neto, en %. */
  minMarginPct: number
}

export type LinePriceResult =
  | { ok: true; unitPrice: number; discountPct: number; netUnitPrice: number; lineTotal: number; marginPct: number | null }
  | { ok: false; error: string }

export const round2 = (n: number) => Math.round(n * 100) / 100

/** Margen sobre el precio neto: (precio − costo) / precio. */
export function marginPct(netPrice: number, cost: number | null): number | null {
  if (cost === null || cost <= 0 || netPrice <= 0) return null
  return round2(((netPrice - cost) / netPrice) * 100)
}

/** Descuento máximo (%) que respeta el margen mínimo. Sin costo conocido no se permite descuento. */
export function maxDiscountPct(listPrice: number, cost: number | null, minMarginPct: number): number {
  if (cost === null || cost <= 0 || listPrice <= 0) return 0
  // net = list·(1−d) y (net − cost)/net ≥ m  ⇒  net ≥ cost/(1−m)
  const minNet = cost / (1 - minMarginPct / 100)
  const d = (1 - minNet / listPrice) * 100
  return Math.max(0, Math.floor(d * 100) / 100)
}

/** Valida una línea de venta: cantidad, descuento y margen mínimo. */
export function priceLine(i: LinePriceInput): LinePriceResult {
  if (!Number.isFinite(i.listPrice) || i.listPrice <= 0) return { ok: false, error: 'El producto no tiene precio de lista válido.' }
  if (!Number.isInteger(i.quantity) || i.quantity < 1) return { ok: false, error: 'La cantidad debe ser un entero mayor que cero.' }
  if (!Number.isFinite(i.discountPct) || i.discountPct < 0 || i.discountPct > 100) return { ok: false, error: 'El descuento debe estar entre 0 y 100 %.' }
  if (i.minMarginPct < 0 || i.minMarginPct >= 100) return { ok: false, error: 'El margen mínimo configurado no es válido.' }

  const net = i.listPrice * (1 - i.discountPct / 100)
  const margin = marginPct(net, i.cost)
  if (i.discountPct > 0) {
    const max = maxDiscountPct(i.listPrice, i.cost, i.minMarginPct)
    if (i.discountPct > max) {
      return { ok: false, error: `El descuento de ${i.discountPct} % deja el margen por debajo del mínimo de ${i.minMarginPct} % (máximo permitido: ${max} %).` }
    }
  }
  if (margin !== null && margin < i.minMarginPct) {
    return { ok: false, error: `El precio de lista tiene un margen de ${margin} %, por debajo del mínimo de ${i.minMarginPct} %. Gerencia debe revisar el precio.` }
  }
  return {
    ok: true,
    unitPrice: round2(i.listPrice),
    discountPct: i.discountPct,
    netUnitPrice: round2(net),
    lineTotal: round2(net * i.quantity),
    marginPct: margin,
  }
}

/** Fecha de vencimiento de una cotización a partir de los días de vigencia. */
export function validUntilFrom(now: Date, days: number): Date {
  return new Date(now.getTime() + days * 86_400_000)
}

/** Horas transcurridas entre la entrada de la solicitud y el envío del precio (2 decimales). */
export function responseHours(receivedAt: Date, sentAt: Date): number {
  return round2(Math.max(0, sentAt.getTime() - receivedAt.getTime()) / 3_600_000)
}
