import { describe, expect, it } from 'vitest'
import { computeKpis, estadoDe, median, reminderVersion, type KpiInput, type QuoteRow } from '../lib/kpi-rules'

// Línea base que reproduce el expediente: 96 cotizaciones históricas, 44 ganadas (45,8 %), mediana 4 h.
function hist(n: number, status: string, type: string, hours: number): QuoteRow[] {
  return Array.from({ length: n }, () => ({ historical: true, auto: false, channel: 'WhatsApp', status, responseHours: hours, customerType: type }))
}
const base: KpiInput = {
  quotes: [
    ...hist(26, 'CONVERTIDA', 'TALLER', 1), ...hist(28, 'RECHAZADA', 'TALLER', 9),
    ...hist(18, 'CONVERTIDA', 'PARTICULAR', 2), ...hist(24, 'RECHAZADA', 'PARTICULAR', 4),
  ],
  advisorResponseHours: [], advisorRequests: 0, orderDistinctProducts: [], reminders: [],
  campaigns: [
    { code: 'CMP-01', investment: 650000, baselineSales: 59000, newSales: 0 },
    { code: 'CMP-02', investment: 850000, baselineSales: 1539000, newSales: 0 },
    { code: 'CMP-03', investment: 0, baselineSales: 2855000, newSales: 0 },
  ],
}
const byId = (input: KpiInput, metas = {}) => Object.fromEntries(computeKpis(input, metas).map((k) => [k.id, k]))

describe('Indicadores: línea base del expediente', () => {
  it('1. Son exactamente los 9 de la guía', () => {
    expect(computeKpis(base).map((k) => k.id)).toEqual([
      'tiempo_respuesta', 'respuestas_automaticas', 'tasa_cierre', 'cotizaciones_con_canal', 'recuperadas_recordatorio',
      'venta_cruzada', 'conversion_segmento', 'roas_campana', 'ab_recordatorio',
    ])
  })

  it('2. Tasa de cierre base 45,8 %, mediana base 4 h, canal 100 %, automáticas 0 %', () => {
    const k = byId(base)
    expect(k.tasa_cierre.lineaBase).toBe(45.8)
    expect(k.tiempo_respuesta.lineaBase).toBe(4)
    expect(k.cotizaciones_con_canal.lineaBase).toBe(100)
    expect(k.respuestas_automaticas.lineaBase).toBe(0)
  })

  it('3. Conversión por segmento y ROAS desde el expediente', () => {
    const k = byId(base)
    expect(k.conversion_segmento.detalle.map((d) => d.lineaBase)).toEqual([48.1, 42.9])
    expect(k.conversion_segmento.lineaBase).toBe(42.9)
    expect(k.roas_campana.lineaBase).toBe(1.07) // (59.000 + 1.539.000) / 1.500.000; CMP-03 sin inversión no entra
  })

  it('4. Sin datos del MVP todo queda «sin datos», nunca en rojo', () => {
    expect(computeKpis(base).every((k) => k.estado === 'sin_datos')).toBe(true)
  })
})

describe('Indicadores: valores del MVP y semáforo', () => {
  const mvp: KpiInput = {
    ...base,
    quotes: [
      ...base.quotes,
      ...Array.from({ length: 6 }, () => ({ historical: false, auto: true, channel: 'WhatsApp', status: 'ENVIADA', responseHours: 0, customerType: 'TALLER' })),
      { historical: false, auto: false, channel: '', status: 'CONVERTIDA', responseHours: 3, customerType: 'TALLER' },
      { historical: false, auto: false, channel: 'Correo', status: 'RECHAZADA', responseHours: 5, customerType: 'PARTICULAR' },
    ],
    advisorResponseHours: [0.5, 2], advisorRequests: 3, orderDistinctProducts: [1, 2, 3, 1],
    reminders: [{ version: 'A', converted: true }, { version: 'A', converted: false }, { version: 'B', converted: false }],
  }

  it('5. Mediana con respuestas automáticas y del asesor; automáticas 6 de 9', () => {
    const k = byId(mvp)
    expect(k.tiempo_respuesta.actual).toBe(0) // 0×6, 0.5, 2, 3, 5 → mediana 0
    expect(k.tiempo_respuesta.estado).toBe('verde')
    expect(k.respuestas_automaticas.actual).toBe(66.7)
  })

  it('6. Canal faltante baja el indicador; venta cruzada 50 %; A/B gana la versión A', () => {
    const k = byId(mvp)
    expect(k.cotizaciones_con_canal.actual).toBe(87.5)
    expect(k.cotizaciones_con_canal.estado).toBe('rojo')
    expect(k.venta_cruzada.actual).toBe(50)
    expect(k.ab_recordatorio.actual).toBe(50)
    expect(k.ab_recordatorio.nota).toContain('versión a')
  })

  it('7. Las metas configuradas reemplazan las de por defecto', () => {
    const k = byId(mvp, { respuestas_automaticas: 80 })
    expect(k.respuestas_automaticas.meta).toBe(80)
    expect(k.respuestas_automaticas.estado).toBe('amarillo') // mejora la base (0 %) sin llegar a 80 %
  })

  it('8. Semáforo, mediana y versión A/B', () => {
    expect(estadoDe(3, 4, 1, 'menor')).toBe('amarillo')
    expect(estadoDe(5, 4, 1, 'menor')).toBe('rojo')
    expect(estadoDe(null, 4, 1, 'menor')).toBe('sin_datos')
    expect(median([5, 1, 3, 2])).toBe(2.5)
    expect(reminderVersion('Recordatorio · versión:B')).toBe('B')
    expect(reminderVersion('sin versión')).toBeNull()
  })
})
