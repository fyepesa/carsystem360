// Reglas puras de Mapa y rutas (sin red ni base de datos, para Vitest):
// distancias, ubicación aproximada por barrio, orden de paradas con franjas y capacidad,
// lectura de la respuesta de OpenRouteService (VROOM) y resumen anónimo para la IA.

export interface LatLng { lat: number; lng: number }

/** Distancia en línea recta (km) entre dos puntos. */
export function haversineKm(a: LatLng, b: LatLng): number {
  const R = 6371
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

export function validLatLng(lat: unknown, lng: unknown): boolean {
  return typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
}

// ───────────── Ubicación aproximada (respaldo cuando la dirección no se encuentra) ─────────────
// Centros aproximados de barrios y municipios del Valle de Aburrá y capitales. Sirven solo como punto de partida:
// el pin se corrige arrastrándolo en el mapa.
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

const CITY_CENTERS: Record<string, LatLng> = {
  medellin: { lat: 6.2442, lng: -75.5812 },
  bello: { lat: 6.337, lng: -75.558 },
  itagui: { lat: 6.172, lng: -75.611 },
  envigado: { lat: 6.17, lng: -75.585 },
  sabaneta: { lat: 6.151, lng: -75.616 },
  'la estrella': { lat: 6.158, lng: -75.643 },
  caldas: { lat: 6.091, lng: -75.637 },
  copacabana: { lat: 6.348, lng: -75.51 },
  girardota: { lat: 6.377, lng: -75.445 },
  barbosa: { lat: 6.438, lng: -75.331 },
  rionegro: { lat: 6.155, lng: -75.374 },
  bogota: { lat: 4.711, lng: -74.0721 },
  cali: { lat: 3.4516, lng: -76.532 },
}

const BARRIO_CENTERS: Record<string, LatLng> = {
  'medellin|la candelaria': { lat: 6.2476, lng: -75.5658 },
  'medellin|centro': { lat: 6.2476, lng: -75.5658 },
  'medellin|laureles': { lat: 6.2447, lng: -75.5966 },
  'medellin|belen': { lat: 6.231, lng: -75.603 },
  'medellin|manrique': { lat: 6.273, lng: -75.548 },
  'medellin|el poblado': { lat: 6.2088, lng: -75.5674 },
  'medellin|guayabal': { lat: 6.216, lng: -75.588 },
  'medellin|robledo': { lat: 6.278, lng: -75.595 },
  'medellin|castilla': { lat: 6.293, lng: -75.572 },
  'medellin|aranjuez': { lat: 6.28, lng: -75.556 },
  'medellin|buenos aires': { lat: 6.24, lng: -75.553 },
  'medellin|la america': { lat: 6.254, lng: -75.604 },
  'bello|niquia': { lat: 6.338, lng: -75.545 },
  'bello|centro': { lat: 6.337, lng: -75.558 },
  'itagui|santa maria': { lat: 6.189, lng: -75.597 },
  'itagui|ditaires': { lat: 6.17, lng: -75.615 },
  'itagui|centro': { lat: 6.172, lng: -75.611 },
  'envigado|zona centro': { lat: 6.17, lng: -75.585 },
  'envigado|centro': { lat: 6.17, lng: -75.585 },
  'envigado|el portal': { lat: 6.182, lng: -75.58 },
  'sabaneta|aves maria': { lat: 6.147, lng: -75.611 },
  'sabaneta|centro': { lat: 6.151, lng: -75.616 },
}

export type GeoSource = 'DIRECCION' | 'BARRIO' | 'CIUDAD' | 'MANUAL'

/** Punto aproximado por barrio o, si no se conoce, por municipio. null si tampoco se conoce el municipio. */
export function approxLocation(city?: string | null, neighborhood?: string | null): { point: LatLng; source: GeoSource } | null {
  const c = city ? norm(city) : ''
  const b = neighborhood ? norm(neighborhood) : ''
  if (c && b && BARRIO_CENTERS[`${c}|${b}`]) return { point: BARRIO_CENTERS[`${c}|${b}`], source: 'BARRIO' }
  if (c && CITY_CENTERS[c]) return { point: CITY_CENTERS[c], source: 'CIUDAD' }
  return null
}

export const DEFAULT_DEPOT = { nombre: 'Bodega principal', direccion: 'Medellín (ajuste la dirección de la bodega)', ...CITY_CENTERS.medellin }

// ───────────── Horas y jornadas ─────────────
export const SHIFT_HOURS: Record<string, { start: number; end: number }> = {
  'Mañana': { start: 8 * 60, end: 13 * 60 },
  Tarde: { start: 14 * 60, end: 18 * 60 },
}

/** "08:30" → 510. null si el texto no es una hora válida. */
export function toMinutes(hhmm?: string | null): number | null {
  if (!hhmm) return null
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim())
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

export function fromMinutes(min: number): string {
  const m = Math.max(0, Math.round(min))
  return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

// ───────────── Orden de paradas (respaldo local) ─────────────
export interface Stop {
  id: string
  lat: number
  lng: number
  windowStart?: number | null // minutos desde medianoche
  windowEnd?: number | null
  weightKg: number
  volumeM3: number
  priority: number // 1 = empresa (horario comercial), 0 = particular
}

export interface PlanInput {
  depot: LatLng
  stops: Stop[]
  shiftStart: number
  shiftEnd: number
  capacityKg: number
  capacityM3: number
  speedKmh?: number // velocidad urbana promedio
  roadFactor?: number // la vía real es más larga que la línea recta
  serviceMin?: number // minutos por entrega
}

export interface PlannedStop { id: string; seq: number; etaMin: number; waitMin: number; legKm: number }
export interface Unassigned { id: string; reason: string }
export interface Plan { stops: PlannedStop[]; unassigned: Unassigned[]; distanceKm: number; durationMin: number; optimizer: string }

const r1 = (n: number) => Math.round(n * 10) / 10

/**
 * Orden de visita por vecino más cercano con franjas horarias, prioridad de empresas y capacidad,
 * mejorado con 2-opt (solo acepta cambios que mantienen todas las franjas).
 */
export function planRoute(input: PlanInput): Plan {
  const speed = input.speedKmh ?? 22
  const factor = input.roadFactor ?? 1.35
  const service = input.serviceMin ?? 10
  const travel = (a: LatLng, b: LatLng) => {
    const km = haversineKm(a, b) * factor
    return { km, min: (km / speed) * 60 }
  }
  const unassigned: Unassigned[] = []

  // 1. Franjas fuera de la jornada; las demás se recortan a la jornada (no se entrega después de que termina).
  const inShift: Stop[] = []
  for (const s of input.stops) {
    const ws = Math.max(s.windowStart ?? input.shiftStart, input.shiftStart)
    const we = Math.min(s.windowEnd ?? input.shiftEnd, input.shiftEnd)
    if (we - ws < (input.serviceMin ?? 10)) unassigned.push({ id: s.id, reason: 'Su franja horaria no coincide con la jornada.' })
    else inShift.push({ ...s, windowStart: ws, windowEnd: we })
  }

  // 2. Capacidad: primero empresas y franjas que cierran antes.
  const byUrgency = [...inShift].sort((a, b) => b.priority - a.priority || (a.windowEnd ?? 1e9) - (b.windowEnd ?? 1e9))
  let kg = 0
  let m3 = 0
  const loaded: Stop[] = []
  for (const s of byUrgency) {
    if (kg + s.weightKg > input.capacityKg + 1e-9 || m3 + s.volumeM3 > input.capacityM3 + 1e-9) {
      unassigned.push({ id: s.id, reason: 'No cabe en el vehículo (peso o volumen).' })
      continue
    }
    kg += s.weightKg
    m3 += s.volumeM3
    loaded.push(s)
  }

  // Simula una secuencia; devuelve null si alguna parada llega tarde.
  const simulate = (seq: Stop[]) => {
    let pos: LatLng = input.depot
    let t = input.shiftStart
    let km = 0
    const out: PlannedStop[] = []
    for (const s of seq) {
      const leg = travel(pos, s)
      const arrive = t + leg.min
      const start = Math.max(arrive, s.windowStart ?? input.shiftStart)
      if (start > (s.windowEnd ?? input.shiftEnd)) return null
      out.push({ id: s.id, seq: out.length + 1, etaMin: Math.round(start), waitMin: Math.round(start - arrive), legKm: r1(leg.km) })
      km += leg.km
      t = start + service
      pos = s
    }
    const back = travel(pos, input.depot)
    return { out, km: km + back.km, min: t + back.min - input.shiftStart }
  }

  // 3. Vecino más cercano con franjas.
  const remaining = [...loaded]
  const order: Stop[] = []
  let pos: LatLng = input.depot
  let t = input.shiftStart
  while (remaining.length) {
    let best = -1
    let bestScore = Infinity
    // Paradas que hoy todavía se alcanzan; ir primero a otra no debe hacerles perder su franja.
    const reachable = remaining.filter((s) => Math.max(t + travel(pos, s).min, s.windowStart ?? input.shiftStart) <= (s.windowEnd ?? input.shiftEnd))
    remaining.forEach((s, i) => {
      const leg = travel(pos, s)
      const start = Math.max(t + leg.min, s.windowStart ?? input.shiftStart)
      const we = s.windowEnd ?? input.shiftEnd
      if (start > we) return
      let score = start - t
      if (s.priority > 0) score -= 5
      if (we - start < 30) score -= 15
      const after = start + service
      const breaks = reachable.some((o) => o !== s && Math.max(after + travel(s, o).min, o.windowStart ?? input.shiftStart) > (o.windowEnd ?? input.shiftEnd))
      if (breaks) score += 1000
      if (score < bestScore) { bestScore = score; best = i }
    })
    if (best < 0) {
      for (const s of remaining) unassigned.push({ id: s.id, reason: 'No se alcanza a llegar dentro de su franja en esta jornada.' })
      break
    }
    const s = remaining.splice(best, 1)[0]
    const leg = travel(pos, s)
    t = Math.max(t + leg.min, s.windowStart ?? input.shiftStart) + service
    pos = s
    order.push(s)
  }

  // 4. 2-opt respetando franjas.
  let bestSeq = order
  let bestSim = simulate(order)
  let improved = true
  let guard = 0
  while (improved && bestSim && guard++ < 50) {
    improved = false
    for (let i = 0; i < bestSeq.length - 1; i++) {
      for (let k = i + 1; k < bestSeq.length; k++) {
        const cand = [...bestSeq.slice(0, i), ...bestSeq.slice(i, k + 1).reverse(), ...bestSeq.slice(k + 1)]
        const sim = simulate(cand)
        if (sim && sim.km < bestSim.km - 0.05) {
          bestSeq = cand
          bestSim = sim
          improved = true
        }
      }
    }
  }
  const sim = bestSim ?? { out: [], km: 0, min: 0 }
  return { stops: sim.out, unassigned, distanceKm: r1(sim.km), durationMin: Math.round(sim.min), optimizer: 'Local (vecino más cercano + 2-opt)' }
}

// ───────────── OpenRouteService (VROOM) ─────────────
export function buildVroomRequest(input: PlanInput) {
  const sec = (m: number) => Math.round(m * 60)
  return {
    jobs: input.stops.map((s, i) => ({
      id: i + 1,
      location: [s.lng, s.lat],
      service: sec(input.serviceMin ?? 10),
      amount: [Math.round(s.weightKg * 10), Math.round(s.volumeM3 * 1000)],
      time_windows: [[sec(Math.max(s.windowStart ?? input.shiftStart, input.shiftStart)), sec(Math.min(s.windowEnd ?? input.shiftEnd, input.shiftEnd))]],
      priority: s.priority > 0 ? 50 : 0,
    })),
    vehicles: [
      {
        id: 1,
        profile: 'driving-car',
        start: [input.depot.lng, input.depot.lat],
        end: [input.depot.lng, input.depot.lat],
        capacity: [Math.round(input.capacityKg * 10), Math.round(input.capacityM3 * 1000)],
        time_window: [sec(input.shiftStart), sec(input.shiftEnd)],
      },
    ],
    options: { g: true },
  }
}

interface VroomStep { type: string; job?: number; id?: number; arrival?: number; waiting_time?: number; distance?: number }
interface VroomResponse {
  routes?: { steps?: VroomStep[]; distance?: number; duration?: number; geometry?: string }[]
  unassigned?: { id: number }[]
}

/** Convierte la respuesta de VROOM al mismo formato del plan local. */
export function parseVroom(res: VroomResponse, input: PlanInput): Plan & { geometry: LatLng[] } {
  const route = res.routes?.[0]
  const stops: PlannedStop[] = []
  let lastDist = 0
  for (const st of route?.steps ?? []) {
    if (st.type !== 'job') continue
    const idx = (st.job ?? st.id ?? 0) - 1
    const s = input.stops[idx]
    if (!s) continue
    const dist = st.distance ?? lastDist
    stops.push({ id: s.id, seq: stops.length + 1, etaMin: Math.round(((st.arrival ?? 0) + (st.waiting_time ?? 0)) / 60), waitMin: Math.round((st.waiting_time ?? 0) / 60), legKm: r1((dist - lastDist) / 1000) })
    lastDist = dist
  }
  const unassigned = (res.unassigned ?? [])
    .map((u) => input.stops[u.id - 1])
    .filter(Boolean)
    .map((s) => ({ id: s.id, reason: 'El optimizador no la pudo ubicar: capacidad o franja horaria.' }))
  return {
    stops,
    unassigned,
    distanceKm: r1((route?.distance ?? 0) / 1000),
    durationMin: Math.round((route?.duration ?? 0) / 60 + stops.length * (input.serviceMin ?? 10)),
    optimizer: 'OpenRouteService (VROOM)',
    geometry: route?.geometry ? decodePolyline(route.geometry) : [],
  }
}

/** Decodifica una polilínea codificada (precisión 5, formato de Google/ORS). */
export function decodePolyline(str: string, precision = 5): LatLng[] {
  const factor = 10 ** precision
  const out: LatLng[] = []
  let index = 0
  let lat = 0
  let lng = 0
  while (index < str.length) {
    for (const which of [0, 1]) {
      let result = 0
      let shift = 0
      let b: number
      do {
        b = str.charCodeAt(index++) - 63
        result |= (b & 0x1f) << shift
        shift += 5
      } while (b >= 0x20 && index < str.length)
      const delta = result & 1 ? ~(result >> 1) : result >> 1
      if (which === 0) lat += delta
      else lng += delta
    }
    out.push({ lat: lat / factor, lng: lng / factor })
  }
  return out
}

/** Reduce una línea a máximo `max` puntos (para guardarla y dibujarla sin pesar). */
export function thinLine(points: LatLng[], max = 800): LatLng[] {
  if (points.length <= max) return points
  const step = points.length / max
  const out: LatLng[] = []
  for (let i = 0; i < max; i++) out.push(points[Math.floor(i * step)])
  out.push(points[points.length - 1])
  return out
}

// ───────────── Resumen anónimo para la IA ─────────────
export interface StopSummary {
  seq: number
  tipo: 'Empresa' | 'Particular'
  barrio: string
  municipio: string
  franja: string
  llegada: string
  esperaMin: number
  pesoKg: number
}

/** Texto para la IA sin nombres, teléfonos, direcciones ni números de pedido. */
export function buildRouteBrief(r: { fecha: string; jornada: string; optimizador: string; distanciaKm: number; duracionMin: number; capacidadKg: number; paradas: StopSummary[]; sinAsignar: { tipo: string; barrio: string; motivo: string }[] }): string {
  const carga = r.paradas.reduce((a, p) => a + p.pesoKg, 0)
  const lines = [
    `Ruta del ${r.fecha}, jornada ${r.jornada}. Optimizador: ${r.optimizador}.`,
    `Distancia estimada ${r.distanciaKm} km, duración ${r.duracionMin} min, carga ${Math.round(carga * 10) / 10} de ${r.capacidadKg} kg.`,
    'Paradas en orden:',
    ...r.paradas.map((p) => `${p.seq}. ${p.tipo} en ${p.barrio}, ${p.municipio}. Franja ${p.franja}. Llegada estimada ${p.llegada}${p.esperaMin > 0 ? ` (espera ${p.esperaMin} min)` : ''}. ${p.pesoKg} kg.`),
  ]
  if (r.sinAsignar.length) lines.push('Sin asignar:', ...r.sinAsignar.map((u) => `- ${u.tipo} en ${u.barrio}: ${u.motivo}`))
  return lines.join('\n')
}

export const ROUTE_SYSTEM_PROMPT = `Eres el asistente de logística de Carsystem 360, distribuidor de autopartes en el Valle de Aburrá (Colombia).
Recibes una ruta de entregas ya calculada por un optimizador. NO cambies el orden ni inventes datos.
Escribe en español, en tono claro para el conductor, máximo 160 palabras:
1) Resumen de la ruta en una frase (paradas, km, duración).
2) Qué atender primero: empresas (talleres) con franja corta y paradas con espera.
3) Qué no cabe en el día y qué hacer (reprogramar o segundo viaje).
No uses nombres, teléfonos ni direcciones: no los tienes. No uses markdown con tablas.`

/** Explicación de respaldo cuando no hay IA disponible. */
export function ruleExplanation(r: Parameters<typeof buildRouteBrief>[0]): string {
  const parts = [`Ruta de ${r.paradas.length} parada(s), ${r.distanciaKm} km y unos ${r.duracionMin} min en la jornada de la ${r.jornada.toLowerCase()}.`]
  const empresas = r.paradas.filter((p) => p.tipo === 'Empresa')
  if (empresas.length) parts.push(`Prioriza ${empresas.length} empresa(s): ${empresas.map((p) => `parada ${p.seq} (${p.barrio}, ${p.franja})`).join(', ')}.`)
  const espera = r.paradas.filter((p) => p.esperaMin >= 10)
  if (espera.length) parts.push(`Habrá espera en ${espera.map((p) => `parada ${p.seq} (${p.esperaMin} min)`).join(', ')}: llama antes para confirmar.`)
  if (r.sinAsignar.length) parts.push(`${r.sinAsignar.length} entrega(s) no caben hoy (${r.sinAsignar.map((u) => u.barrio).join(', ')}): reprogramar o hacer un segundo viaje.`)
  return parts.join(' ')
}
