import { describe, expect, it } from 'vitest'
import { detailHtml, detailText, linesSummary, mergeLines, splitByStock } from '../lib/request-rules'

describe('Solicitud con varios productos', () => {
  it('1. Une referencias repetidas sumando cantidades y conserva el orden', () => {
    expect(mergeLines([{ sku: 'FR-101', cantidad: 2 }, { sku: 'EL-402', cantidad: 1 }, { sku: 'FR-101', cantidad: 3 }]))
      .toEqual([{ sku: 'FR-101', cantidad: 5 }, { sku: 'EL-402', cantidad: 1 }])
  })

  it('2. Separa lo que se cotiza solo de lo que va al asesor (existencias por línea)', () => {
    const stock = new Map([['FR-101', 10], ['EL-402', 0], ['SU-201', 3]])
    const r = splitByStock([{ sku: 'FR-101', cantidad: 2 }, { sku: 'EL-402', cantidad: 1 }, { sku: 'SU-201', cantidad: 4 }], stock)
    expect(r.auto.map((l) => l.sku)).toEqual(['FR-101'])
    expect(r.asesor).toEqual([{ sku: 'EL-402', cantidad: 1, disponible: 0 }, { sku: 'SU-201', cantidad: 4, disponible: 3 }])
    expect(linesSummary(r.asesor)).toBe('1 × EL-402 + 4 × SU-201')
  })

  it('3. Un disponible negativo cuenta como cero', () => {
    expect(splitByStock([{ sku: 'X-1', cantidad: 1 }], new Map([['X-1', -2]])).asesor[0].disponible).toBe(0)
  })

  it('4. El detalle del correo lista cada línea y escapa el HTML', () => {
    const lineas = [
      { sku: 'FR-101', producto: 'Pastillas <delanteras>', cantidad: 2, precioUnitario: 128000, descuentoPct: 10, totalLinea: 230400 },
      { sku: 'FI-301', producto: 'Filtro de aceite', cantidad: 1, precioUnitario: 32000, descuentoPct: 0, totalLinea: 32000 },
    ]
    const t = detailText(lineas)
    expect(t.split('\n')).toHaveLength(2)
    expect(t).toContain('2 × FR-101')
    expect(t).toContain('(−10 %)')
    const h = detailHtml(lineas)
    expect(h).toContain('&lt;delanteras&gt;')
    expect(h).not.toContain('<delanteras>')
    expect((h.match(/<tr>/g) ?? []).length).toBe(3)
  })
})
