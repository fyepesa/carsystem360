import { describe, expect, it } from 'vitest'
import {
  addBusinessDays, businessDaysLeft, claseDe, colombianHolidays, easterSunday, estadoVigente, fechaDesistimiento, isBusinessDay, maskDoc,
  modoSupresion, semaforo, vencimiento,
} from '@/lib/privacidad-rules'

const d = (s: string) => new Date(`${s}T00:00:00Z`)
// Instante en hora de Colombia (UTC−5).
const co = (s: string) => new Date(`${s}-05:00`)

describe('festivos de Colombia', () => {
  it('calcula la Pascua', () => {
    expect(easterSunday(2026).toISOString().slice(0, 10)).toBe('2026-04-05')
    expect(easterSunday(2027).toISOString().slice(0, 10)).toBe('2027-03-28')
  })

  it('lista los 18 festivos de 2026 con la Ley Emiliani', () => {
    const h = [...colombianHolidays(2026)].sort()
    expect(h).toEqual([
      '2026-01-01', '2026-01-12', '2026-03-23', '2026-04-02', '2026-04-03', '2026-05-01', '2026-05-18', '2026-06-08', '2026-06-15',
      '2026-06-29', '2026-07-20', '2026-08-07', '2026-08-17', '2026-10-12', '2026-11-02', '2026-11-16', '2026-12-08', '2026-12-25',
    ])
  })

  it('no cuenta fines de semana ni festivos como hábiles', () => {
    expect(isBusinessDay(d('2026-12-25'))).toBe(false)
    expect(isBusinessDay(d('2026-12-26'))).toBe(false)
    expect(isBusinessDay(d('2026-12-24'))).toBe(true)
    expect(isBusinessDay(d('2027-01-11'))).toBe(false) // Reyes trasladado
  })
})

describe('plazos de la Ley 1581', () => {
  it('consulta: 10 días hábiles desde el día siguiente (cruza Navidad y Año Nuevo)', () => {
    const due = vencimiento('CONSULTA', co('2026-12-17T10:00:00'))
    expect(due.toISOString()).toBe('2027-01-05T04:59:59.000Z') // 4 de enero de 2027, 23:59:59 en Colombia
  })

  it('reclamo: 15 días hábiles y prórroga de 8', () => {
    expect(vencimiento('SUPRESION', co('2026-12-17T10:00:00')).toISOString().slice(0, 10)).toBe('2027-01-13') // 12 de enero en Colombia
    const prorroga = vencimiento('SUPRESION', co('2026-12-17T10:00:00'), true)
    expect(addBusinessDays(co('2026-12-17T10:00:00'), 23).getTime()).toBe(prorroga.getTime())
  })

  it('usa la fecha de Colombia: una solicitud a las 10 p. m. cuenta desde ese día', () => {
    const noche = co('2026-12-17T22:00:00') // 18 de diciembre en UTC
    expect(vencimiento('CONSULTA', noche).getTime()).toBe(vencimiento('CONSULTA', co('2026-12-17T08:00:00')).getTime())
  })

  it('clasifica consultas y reclamos', () => {
    expect(claseDe('CONSULTA')).toBe('CONSULTA')
    expect(claseDe('PRUEBA')).toBe('CONSULTA')
    expect(claseDe('REVOCATORIA')).toBe('RECLAMO')
  })

  it('días hábiles restantes y semáforo', () => {
    const due = vencimiento('CONSULTA', co('2026-12-17T10:00:00'))
    expect(businessDaysLeft(co('2026-12-30T09:00:00'), due)).toBe(2) // 31 dic y 4 ene
    expect(businessDaysLeft(co('2027-01-04T09:00:00'), due)).toBe(0)
    expect(businessDaysLeft(co('2027-01-06T09:00:00'), due)).toBeLessThan(0)
    expect(semaforo({ status: 'RECIBIDA', dueAt: due }, co('2026-12-30T09:00:00'))).toBe('proxima')
    expect(semaforo({ status: 'RECIBIDA', dueAt: due }, co('2027-01-04T09:00:00'))).toBe('hoy')
    expect(semaforo({ status: 'RECIBIDA', dueAt: due }, co('2027-01-07T09:00:00'))).toBe('vencida')
    expect(semaforo({ status: 'INCOMPLETA', dueAt: null })).toBe('pausada')
    expect(semaforo({ status: 'RESPONDIDA', dueAt: due })).toBe('cerrada')
  })

  it('desistimiento a los 2 meses del requerimiento', () => {
    expect(fechaDesistimiento(d('2026-12-11')).toISOString().slice(0, 10)).toBe('2027-02-11')
  })
})

describe('autorizaciones y supresión', () => {
  it('el registro más reciente de cada finalidad manda', () => {
    const v = estadoVigente([
      { purpose: 'PROMOCIONES', status: 'OTORGADA', createdAt: d('2026-12-01') },
      { purpose: 'PROMOCIONES', status: 'REVOCADA', createdAt: d('2026-12-05') },
      { purpose: 'TRATAMIENTO', status: 'OTORGADA', createdAt: d('2026-12-01') },
      { purpose: 'SEGUIMIENTO', status: 'NEGADA', createdAt: d('2026-12-01') },
      { purpose: 'OTRA', status: 'OTORGADA', createdAt: d('2026-12-09') },
    ])
    expect(v).toEqual({ PROMOCIONES: 'REVOCADA', TRATAMIENTO: 'OTORGADA', SEGUIMIENTO: 'NEGADA' })
  })

  it('con pedidos o facturas solo se bloquea; sin ellos se anonimiza', () => {
    expect(modoSupresion({ pedidos: 0, facturas: 0, pagos: 0 })).toBe('ANONIMIZAR')
    expect(modoSupresion({ pedidos: 2, facturas: 0, pagos: 0 })).toBe('BLOQUEAR')
    expect(modoSupresion({ pedidos: 0, facturas: 1, pagos: 0 })).toBe('BLOQUEAR')
  })

  it('enmascara el documento', () => {
    expect(maskDoc('1036654321')).toBe('******4321')
    expect(maskDoc('123')).toBe('123')
  })
})
