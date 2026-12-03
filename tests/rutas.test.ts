import { describe, expect, it } from 'vitest'
import {
  approxLocation, buildRouteBrief, buildVroomRequest, decodePolyline, haversineKm, parseVroom, planRoute, ruleExplanation, toMinutes, fromMinutes,
  type PlanInput,
} from '../lib/route-rules'

const depot = { lat: 6.2442, lng: -75.5812 } // Medellín
const base: Omit<PlanInput, 'stops'> = { depot, shiftStart: 480, shiftEnd: 780, capacityKg: 100, capacityM3: 2 }

describe('mapa y rutas: utilidades', () => {
  it('distancia en línea recta razonable (Medellín → Envigado ≈ 9 km)', () => {
    const km = haversineKm(depot, { lat: 6.17, lng: -75.585 })
    expect(km).toBeGreaterThan(7)
    expect(km).toBeLessThan(10)
  })
  it('ubicación aproximada por barrio y por municipio, sin tildes ni mayúsculas', () => {
    expect(approxLocation('Medellín', 'Belén')?.source).toBe('BARRIO')
    expect(approxLocation('MEDELLIN', 'belen')?.source).toBe('BARRIO')
    expect(approxLocation('Itagüí', 'Barrio desconocido')?.source).toBe('CIUDAD')
    expect(approxLocation('Pueblo X', null)).toBeNull()
  })
  it('horas HH:MM', () => {
    expect(toMinutes('08:30')).toBe(510)
    expect(toMinutes('8:30')).toBeNull()
    expect(toMinutes('25:00')).toBeNull()
    expect(fromMinutes(510)).toBe('08:30')
  })
  it('decodifica polilíneas codificadas', () => {
    // Ejemplo de la documentación de Google.
    const pts = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')
    expect(pts).toHaveLength(3)
    expect(pts[0].lat).toBeCloseTo(38.5)
    expect(pts[2].lng).toBeCloseTo(-126.453)
  })
})

describe('mapa y rutas: orden de paradas', () => {
  const stops = [
    { id: 'lejos', lat: 6.338, lng: -75.545, weightKg: 10, volumeM3: 0.1, priority: 0 }, // Niquía
    { id: 'cerca', lat: 6.2476, lng: -75.5758, weightKg: 10, volumeM3: 0.1, priority: 0 }, // a ~0,8 km de la bodega
    { id: 'medio', lat: 6.231, lng: -75.603, weightKg: 10, volumeM3: 0.1, priority: 0 }, // Belén
  ]

  it('visita todas las paradas y no recorre más que el orden de llegada de los pedidos', () => {
    const p = planRoute({ ...base, stops })
    expect(p.stops.map((s) => s.id).sort()).toEqual(['cerca', 'lejos', 'medio'])
    const naive = [depot, ...stops, depot].slice(1).reduce((a, s, i, arr) => a + haversineKm(i ? arr[i - 1] : depot, s) * 1.35, 0)
    expect(p.distanceKm).toBeLessThanOrEqual(Math.round(naive * 10) / 10 + 0.1)
    expect(p.unassigned).toEqual([])
    expect(p.distanceKm).toBeGreaterThan(0)
    expect(p.stops[0].etaMin).toBeGreaterThanOrEqual(480)
  })

  it('respeta la franja: la parada que cierra temprano va primero aunque esté lejos', () => {
    const p = planRoute({ ...base, stops: stops.map((s) => (s.id === 'lejos' ? { ...s, windowEnd: 530 } : s)) })
    expect(p.stops[0].id).toBe('lejos')
    expect(p.stops[0].etaMin).toBeLessThanOrEqual(530)
  })

  it('espera si llega antes de que abran', () => {
    const p = planRoute({ ...base, stops: [{ ...stops[1], windowStart: 600 }] })
    expect(p.stops[0].etaMin).toBe(600)
    expect(p.stops[0].waitMin).toBeGreaterThan(0)
  })

  it('deja fuera lo que no cabe, dando prioridad a las empresas', () => {
    const p = planRoute({
      ...base,
      capacityKg: 25,
      stops: [
        { ...stops[0], weightKg: 15, priority: 1 },
        { ...stops[1], weightKg: 15, priority: 0 },
      ],
    })
    expect(p.stops.map((s) => s.id)).toEqual(['lejos'])
    expect(p.unassigned[0]).toMatchObject({ id: 'cerca', reason: expect.stringMatching(/No cabe/) })
  })

  it('marca las franjas que no coinciden con la jornada', () => {
    const p = planRoute({ ...base, stops: [{ ...stops[1], windowStart: 900, windowEnd: 960 }] })
    expect(p.stops).toEqual([])
    expect(p.unassigned[0].reason).toMatch(/jornada/)
  })
})

describe('mapa y rutas: OpenRouteService e IA', () => {
  const input: PlanInput = {
    ...base,
    stops: [
      { id: 'a', lat: 6.25, lng: -75.57, weightKg: 12.5, volumeM3: 0.05, priority: 1, windowStart: 480, windowEnd: 600 },
      { id: 'b', lat: 6.24, lng: -75.6, weightKg: 4, volumeM3: 0.02, priority: 0 },
    ],
  }
  it('arma la solicitud de VROOM con [lng, lat], franjas en segundos y capacidad', () => {
    const r = buildVroomRequest(input)
    expect(r.jobs[0].location).toEqual([-75.57, 6.25])
    expect(r.jobs[0].time_windows).toEqual([[28800, 36000]])
    expect(r.jobs[0].amount).toEqual([125, 50])
    expect(r.jobs[0].priority).toBe(50)
    expect(r.vehicles[0].capacity).toEqual([1000, 2000])
  })
  it('lee la respuesta de VROOM y las no asignadas', () => {
    const p = parseVroom(
      {
        routes: [{ distance: 8400, duration: 1500, steps: [{ type: 'start' }, { type: 'job', job: 2, arrival: 29400, distance: 3000 }, { type: 'end' }] }],
        unassigned: [{ id: 1 }],
      },
      input,
    )
    expect(p.stops).toEqual([{ id: 'b', seq: 1, etaMin: 490, waitMin: 0, legKm: 3 }])
    expect(p.unassigned.map((u) => u.id)).toEqual(['a'])
    expect(p.distanceKm).toBe(8.4)
  })
  it('el resumen para la IA no lleva datos personales', () => {
    const brief = {
      fecha: '2026-12-04', jornada: 'Mañana', optimizador: 'Local', distanciaKm: 12, duracionMin: 70, capacidadKg: 500,
      paradas: [{ seq: 1, tipo: 'Empresa' as const, barrio: 'Belén', municipio: 'Medellín', franja: '08:00–10:00', llegada: '08:20', esperaMin: 0, pesoKg: 12 }],
      sinAsignar: [{ tipo: 'Particular', barrio: 'Niquía', motivo: 'no cabe' }],
    }
    const text = buildRouteBrief(brief)
    expect(text).toContain('Empresa en Belén')
    expect(text).not.toMatch(/@|\d{7,}|Calle|Carrera|PED-/)
    expect(ruleExplanation(brief)).toMatch(/1 entrega\(s\) no caben/)
  })
})
