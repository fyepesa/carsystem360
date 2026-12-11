// Tarifas iniciales de impuestos y retenciones. Son parámetros editables desde Contabilidad › Impuestos:
// la norma cambia (p. ej. el Decreto 572 de 2025 fue suspendido el 8-may-2026 y volvió a regir el 1-jul-2026),
// así que el contador debe revisarlas. Fuentes verificadas el 2026-12-11 (ver docs/contabilidad.md).

export type TaxSeed = {
  code: string
  kind: 'IVA' | 'RETEFUENTE' | 'RETEIVA' | 'RETEICA'
  name: string
  rate: number
  rateNonDeclarant?: number
  baseUvt: number
  concept: string
  accountCode: string
  legalRef: string
  active?: boolean
}

export const TAX_RULES_BASE: TaxSeed[] = [
  { code: 'IVA19', kind: 'IVA', name: 'IVA tarifa general', rate: 19, baseUvt: 0, concept: 'VENTAS', accountCode: '2408', legalRef: 'Art. 468 E.T.' },
  { code: 'IVA5', kind: 'IVA', name: 'IVA tarifa diferencial', rate: 5, baseUvt: 0, concept: 'VENTAS', accountCode: '2408', legalRef: 'Art. 468-1 E.T.' },
  { code: 'RF-COMPRAS', kind: 'RETEFUENTE', name: 'Retención en la fuente por compras', rate: 2.5, rateNonDeclarant: 3.5, baseUvt: 10, concept: 'COMPRAS', accountCode: '236540', legalRef: 'Decreto 572 de 2025 (rige desde 1-jul-2026, Auto 30229 del Consejo de Estado)' },
  { code: 'RF-SERVICIOS', kind: 'RETEFUENTE', name: 'Retención en la fuente por servicios generales', rate: 4, rateNonDeclarant: 6, baseUvt: 2, concept: 'SERVICIOS', accountCode: '236525', legalRef: 'Decreto 572 de 2025' },
  { code: 'RF-HONORARIOS', kind: 'RETEFUENTE', name: 'Retención en la fuente por honorarios', rate: 11, rateNonDeclarant: 10, baseUvt: 0, concept: 'HONORARIOS', accountCode: '236515', legalRef: 'Art. 392 E.T. y DUR 1625 de 2016 (11 % personas jurídicas; 10 % u 11 % personas naturales según el caso)' },
  { code: 'RF-ARRIENDOS', kind: 'RETEFUENTE', name: 'Retención en la fuente por arrendamiento de inmuebles', rate: 3.5, baseUvt: 10, concept: 'ARRENDAMIENTOS', accountCode: '236530', legalRef: 'DUR 1625 de 2016' },
  { code: 'RETEIVA', kind: 'RETEIVA', name: 'Retención de IVA', rate: 15, baseUvt: 0, concept: 'TODOS', accountCode: '2367', legalRef: 'Art. 437-1 E.T.' },
  { code: 'RETEICA', kind: 'RETEICA', name: 'Retención de ICA (tarifa del municipio)', rate: 0, baseUvt: 0, concept: 'TODOS', accountCode: '2368', legalRef: 'Acuerdo municipal: configure la tarifa (por mil ÷ 10 = %)', active: false },
]

export const CONCEPTOS_COMPRA = ['INVENTARIO', 'SERVICIOS', 'HONORARIOS', 'ARRENDAMIENTOS', 'GASTO'] as const
export type ConceptoCompra = (typeof CONCEPTOS_COMPRA)[number]

/** Concepto de retención que corresponde al concepto de la compra. */
export function withholdingConcept(c: ConceptoCompra): string {
  return c === 'INVENTARIO' || c === 'GASTO' ? 'COMPRAS' : c
}

export const CONCEPTO_LABELS: Record<ConceptoCompra, string> = {
  INVENTARIO: 'Mercancía para la venta',
  SERVICIOS: 'Servicios',
  HONORARIOS: 'Honorarios',
  ARRENDAMIENTOS: 'Arrendamientos',
  GASTO: 'Otros gastos (bienes)',
}
