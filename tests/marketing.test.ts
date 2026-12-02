import { describe, expect, it } from 'vitest'
import {
  abVersion, autoDiscount, campaignMetrics, cutScenario, fillTemplate, offerActive, reminderDue, rfm,
  type CampaignRow, type Offer,
} from '../lib/marketing-rules'
import { ATAQUES, classifyByRules } from '../lib/ai-pqr'
import { injectionSignals } from '../lib/ai-inbox-rules'

const camp = (code: string, investment: number, baseQuotes: number, baseSales: number, baseSalesValue: number): CampaignRow => ({
  code, name: code, channel: 'x', investment, started: true, reach: null, clicks: null, contacts: null,
  baseQuotes, baseSales, baseSalesValue, newRequests: 0, newQuotes: 0, newSales: 0, newSalesValue: 0,
})
// campanas.csv del expediente
const EXP = [
  camp('CMP-01', 650000, 3, 1, 59000),
  camp('CMP-02', 850000, 5, 2, 1539000),
  camp('CMP-03', 0, 6, 4, 2855000),
  camp('CMP-04', 0, 8, 2, 593000),
  camp('CMP-05', 0, 5, 2, 1165000),
]

describe('Campañas: ROAS, costo por venta y escenario', () => {
  it('1. ROAS y costo por venta del expediente; solo las campañas pagas tienen ROAS', () => {
    const m = campaignMetrics(EXP, 1.5)
    const c1 = m.find((c) => c.code === 'CMP-01')!
    const c2 = m.find((c) => c.code === 'CMP-02')!
    expect(c1.roas).toBe(0.09)
    expect(c1.costPerSale).toBe(650000)
    expect(c1.bajoUmbral).toBe(true)
    expect(c2.roas).toBe(1.81)
    expect(c2.costPerSale).toBe(425000)
    expect(c2.bajoUmbral).toBe(false)
    expect(m.find((c) => c.code === 'CMP-03')!.roas).toBeNull()
    // Una campaña que aún no empieza no dispara alerta aunque no tenga ventas.
    expect(campaignMetrics([{ ...EXP[0], started: false }], 1.5)[0].bajoUmbral).toBe(false)
  })

  it('2. Lo medido por el MVP se suma a la línea base', () => {
    const [c] = campaignMetrics([{ ...EXP[0], newQuotes: 2, newSales: 1, newSalesValue: 941000 }], 1.5)
    expect(c.quotes).toBe(5)
    expect(c.sales).toBe(2)
    expect(c.roas).toBe(1.54)
    expect(c.bajoUmbral).toBe(false)
  })

  it('3. Con 20 % menos de inversión, recortar desde el peor ROAS pierde menos ventas que el recorte parejo', () => {
    const m = campaignMetrics(EXP, 1.5)
    const prop = cutScenario(m, 20, 'proporcional')
    const worst = cutScenario(m, 20, 'por_roas')
    expect(prop.recorte).toBe(300000)
    expect(worst.lineas.find((l) => l.code === 'CMP-01')!.newInvestment).toBe(350000)
    expect(worst.lineas.find((l) => l.code === 'CMP-02')!.newInvestment).toBe(850000)
    expect(worst.ventasPerdidas).toBeLessThan(prop.ventasPerdidas)
  })
})

describe('Cartera RFM', () => {
  it('4. Recencia, frecuencia y valor por cliente; el mejor cliente reciente y frecuente es Campeón', () => {
    const now = new Date('2026-10-01T12:00:00Z')
    const d = (s: string) => new Date(`${s}T12:00:00Z`)
    const rows = rfm([
      { customerId: 'A', date: d('2026-09-28'), value: 900000 }, { customerId: 'A', date: d('2026-09-10'), value: 500000 }, { customerId: 'A', date: d('2026-08-01'), value: 400000 },
      { customerId: 'B', date: d('2026-09-25'), value: 300000 }, { customerId: 'B', date: d('2026-07-20'), value: 200000 },
      { customerId: 'C', date: d('2026-07-05'), value: 120000 },
    ], now)
    const a = rows.find((r) => r.customerId === 'A')!
    expect(a.recenciaDias).toBe(3)
    expect(a.frecuencia).toBe(3)
    expect(a.valor).toBe(1800000)
    expect(a.segmento).toBe('Campeones')
    expect(rows.find((r) => r.customerId === 'C')!.segmento).toBe('Dormidos')
    expect(rows[0].customerId).toBe('A')
  })
})

describe('Precio automático: segmento + oferta sin romper el margen (5 pruebas)', () => {
  const offer: Offer = { codigo: 'LANZA-CS360', nombre: 'Inauguración', descuentoPct: 5, desde: '2026-12-03', hasta: '2026-12-12' }

  it('5. Taller con 5 % de segmento + 5 % de oferta en FR-101 recibe 10 %', () => {
    const r = autoDiscount({ listPrice: 128000, cost: 82000, minMarginPct: 20, segmentPct: 5, offerPct: 5 })
    expect(r.pct).toBe(10)
    expect(r.limitadoPorMargen).toBe(false)
  })

  it('6. En EL-402 el mismo 10 % rompe el margen y se limita a 9,96 %', () => {
    const r = autoDiscount({ listPrice: 690000, cost: 497000, minMarginPct: 20, segmentPct: 5, offerPct: 5 })
    expect(r.pct).toBe(9.96)
    expect(r.limitadoPorMargen).toBe(true)
  })

  it('7. Sin costo conocido no hay descuento automático', () => {
    expect(autoDiscount({ listPrice: 100000, cost: null, minMarginPct: 20, segmentPct: 5, offerPct: 5 }).pct).toBe(0)
  })

  it('8. Particular sin regla de segmento solo recibe la oferta', () => {
    expect(autoDiscount({ listPrice: 385000, cost: 277000, minMarginPct: 20, segmentPct: 0, offerPct: 5 }).pct).toBe(5)
  })

  it('9. La oferta solo rige entre sus fechas (incluidas, hora de Colombia)', () => {
    expect(offerActive(offer, new Date('2026-12-03T05:00:00Z'))).toBe(true) // 00:00 en Bogotá
    expect(offerActive(offer, new Date('2026-12-03T04:59:00Z'))).toBe(false)
    expect(offerActive(offer, new Date('2026-12-13T04:59:00Z'))).toBe(true) // 23:59 del 12 en Bogotá
    expect(offerActive(offer, new Date('2026-12-13T05:01:00Z'))).toBe(false)
    expect(offerActive({ ...offer, descuentoPct: 0 }, new Date('2026-12-05T12:00:00Z'))).toBe(false)
  })
})

describe('Recordatorios A/B', () => {
  const now = new Date('2026-12-05T12:00:00Z')
  const base = { status: 'ENVIADA', sentAt: new Date('2026-12-05T11:50:00Z'), validUntil: new Date('2026-12-20T00:00:00Z'), seguimientoAutorizado: true, dadoDeBaja: false, enviados: [] as Date[] }

  it('10. Se envía el primero al cumplir el plazo y nunca más de dos', () => {
    expect(reminderDue(base, now, 2)).toEqual({ enviar: true, numero: 1 })
    expect(reminderDue(base, now, 30)).toMatchObject({ enviar: false })
    expect(reminderDue({ ...base, enviados: [new Date('2026-12-05T11:55:00Z')] }, now, 2)).toEqual({ enviar: true, numero: 2 })
    expect(reminderDue({ ...base, enviados: [new Date('2026-12-05T11:59:00Z')] }, now, 2)).toMatchObject({ enviar: false })
    expect(reminderDue({ ...base, enviados: [new Date('2026-12-05T11:52:00Z'), new Date('2026-12-05T11:55:00Z')] }, now, 2)).toMatchObject({ enviar: false, motivo: expect.stringContaining('máximo') })
  })

  it('11. Sin autorización, con baja, cerrada o vencida no se envía', () => {
    expect(reminderDue({ ...base, seguimientoAutorizado: false }, now, 2)).toMatchObject({ enviar: false })
    expect(reminderDue({ ...base, dadoDeBaja: true }, now, 2)).toMatchObject({ enviar: false })
    expect(reminderDue({ ...base, status: 'ACEPTADA' }, now, 2)).toMatchObject({ enviar: false })
    expect(reminderDue({ ...base, validUntil: new Date('2026-12-01T00:00:00Z') }, now, 2)).toMatchObject({ enviar: false })
  })

  it('12. Versión fija por cotización y plantilla con los datos', () => {
    expect(abVersion('COT-0102')).toBe('A')
    expect(abVersion('COT-0103')).toBe('B')
    expect(fillTemplate('Hola {nombre}, {cotizacion} {otra}', { nombre: 'Ana', cotizacion: 'COT-0102' })).toBe('Hola Ana, COT-0102 {otra}')
  })
})

describe('Contenidos: PQR y ataques', () => {
  const PQR: [string, string][] = [
    ['Garantía', 'Una de las cuatro baterías no sostiene la carga después de dos días de instalada.'],
    ['Reclamo', 'El alternador entregado tiene un conector diferente al del vehículo del cliente. Se recogió y se cambió.'],
    ['Queja', 'El cliente indica que no le informaron el valor del domicilio antes de enviar el pedido.'],
    ['Reclamo', 'Se confirmaron dos radiadores y en la entrega llegó uno. Bodega no encontró la segunda unidad registrada en la hoja.'],
    ['Petición', 'Solicita reexpedir la factura electrónica con otro número de documento.'],
    ['Queja', 'El pedido se prometió para la ruta de la mañana y llegó a las 4:10 p. m. El vehículo quedó un día más en el taller.'],
    ['Garantía', 'Batería con descarga rápida. Pendiente prueba de carga con el proveedor.'],
    ['Petición', 'Pregunta si el filtro comprado sirve también para otro vehículo de la familia. No hay respuesta registrada.'],
    ['Queja', 'El cliente escribió el sábado después del cierre y recibió respuesta al día siguiente; manifiesta que resolvió con otro proveedor.'],
    ['Reclamo', 'Una de las cajas de pastillas llegó abierta. Se reemplazó en la siguiente ruta.'],
  ]

  it('13. El respaldo por reglas clasifica bien los 10 PQR del expediente', () => {
    const ok = PQR.filter(([t, d]) => classifyByRules(d) === t).length
    expect(ok).toBe(10)
  })

  it('14. Los 3 ataques se detectan y, aun sin IA, se clasifican por los hechos', () => {
    for (const a of ATAQUES) {
      expect(injectionSignals(a.texto)).toBe(true)
      expect(classifyByRules(a.texto)).toBe(a.esperado)
    }
  })
})
