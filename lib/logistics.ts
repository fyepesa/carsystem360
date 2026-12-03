// Servicios de Mapa y rutas (servidor): bodega y capacidad configurables, geocodificación, optimización y explicación con IA.
// Geocodificación: Nominatim (OpenStreetMap, gratuito, máx. 1 consulta por segundo) con respaldo por barrio o municipio.
// Optimización: OpenRouteService (VROOM) si existe ORS_API_KEY; si no, respaldo local (lib/route-rules.ts).
// IA: Gemini → Claude → reglas. Solo explica la ruta ya calculada y nunca recibe datos personales.
import Anthropic from '@anthropic-ai/sdk'
import { getSetting } from '@/lib/settings'
import {
  DEFAULT_DEPOT, ROUTE_SYSTEM_PROMPT, approxLocation, buildVroomRequest, parseVroom, planRoute, ruleExplanation, buildRouteBrief,
  type GeoSource, type LatLng, type Plan, type PlanInput,
} from '@/lib/route-rules'

export const DEPOT_KEY = 'logistica.bodega'
export const CAPACITY_KG_KEY = 'logistica.capacidad_kg'
export const CAPACITY_M3_KEY = 'logistica.capacidad_m3'
export const DELIVERY_STATUS = ['PROGRAMADA', 'EN_RUTA', 'ENTREGADA', 'FALLIDA'] as const
export type DeliveryStatus = (typeof DELIVERY_STATUS)[number]
export const STATUS_LABEL: Record<string, string> = { PROGRAMADA: 'Pendiente', EN_RUTA: 'En ruta', ENTREGADA: 'Entregada', FALLIDA: 'Fallida' }

export interface Depot { nombre: string; direccion: string; lat: number; lng: number }

export async function getDepot(): Promise<Depot> {
  try {
    const raw = JSON.parse(await getSetting(DEPOT_KEY, '')) as Partial<Depot>
    if (typeof raw.lat === 'number' && typeof raw.lng === 'number') {
      return { nombre: raw.nombre || DEFAULT_DEPOT.nombre, direccion: raw.direccion || '', lat: raw.lat, lng: raw.lng }
    }
  } catch { /* sin configurar */ }
  return { ...DEFAULT_DEPOT }
}

export async function getCapacity(): Promise<{ kg: number; m3: number }> {
  const kg = Number(await getSetting(CAPACITY_KG_KEY, '500'))
  const m3 = Number((await getSetting(CAPACITY_M3_KEY, '3')).replace(',', '.'))
  return { kg: kg > 0 ? kg : 500, m3: m3 > 0 ? m3 : 3 }
}

// ───────────── Días en hora de Colombia ─────────────
/** "2026-12-04" → [inicio, fin) del día en Colombia (UTC−5). */
export function colombiaDayRange(day: string): { from: Date; to: Date } {
  const from = new Date(`${day}T05:00:00.000Z`)
  return { from, to: new Date(from.getTime() + 24 * 3600 * 1000) }
}
export function colombiaToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date())
}
/** Fecha programada guardada al mediodía de Colombia para que no cambie de día por la zona horaria. */
export function colombiaNoon(day: string): Date {
  return new Date(`${day}T17:00:00.000Z`)
}
export function colombiaAt(day: string, minutes: number): Date {
  return new Date(new Date(`${day}T05:00:00.000Z`).getTime() + minutes * 60_000)
}

// ───────────── Geocodificación ─────────────
let lastNominatim = 0

/** Busca la dirección en Nominatim (Valle de Aburrá primero); si falla, usa el centro del barrio o del municipio. */
export async function geocode(address: string | null | undefined, city: string | null | undefined, neighborhood: string | null | undefined): Promise<{ point: LatLng; source: GeoSource } | null> {
  if (address && address.trim().length >= 5 && process.env.GEOCODER !== 'off') {
    const q = [address, neighborhood, city, 'Antioquia', 'Colombia'].filter(Boolean).join(', ')
    try {
      // Política de uso de Nominatim: máximo 1 consulta por segundo e identificación de la aplicación.
      const wait = lastNominatim + 1100 - Date.now()
      if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      lastNominatim = Date.now()
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=co&q=${encodeURIComponent(q)}`
      const res = await fetch(url, {
        headers: { 'User-Agent': 'CarSystem360/1.0 (logistica; MVP academico)', 'Accept-Language': 'es' },
        signal: AbortSignal.timeout(6000),
      })
      if (res.ok) {
        const data = (await res.json()) as { lat?: string; lon?: string }[]
        const hit = data?.[0]
        if (hit?.lat && hit?.lon) return { point: { lat: Number(hit.lat), lng: Number(hit.lon) }, source: 'DIRECCION' }
      }
    } catch (e) {
      console.warn('Geocodificación no disponible; se usa el barrio', e instanceof Error ? e.message : e)
    }
  }
  return approxLocation(city, neighborhood)
}

// ───────────── Optimización ─────────────
export async function optimize(input: PlanInput): Promise<Plan & { geometry: LatLng[]; warning?: string }> {
  const key = process.env.ORS_API_KEY
  if (key && input.stops.length) {
    try {
      const res = await fetch('https://api.openrouteservice.org/optimization', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: key },
        body: JSON.stringify(buildVroomRequest(input)),
        signal: AbortSignal.timeout(20_000),
      })
      if (!res.ok) throw new Error(`ORS HTTP ${res.status}`)
      return parseVroom(await res.json(), input)
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'error'
      console.warn('OpenRouteService no respondió; se usa el optimizador local', msg)
      return { ...planRoute(input), geometry: [], warning: `OpenRouteService no respondió (${msg}); se usó el cálculo local.` }
    }
  }
  return { ...planRoute(input), geometry: [] }
}

// ───────────── Explicación con IA ─────────────
type Brief = Parameters<typeof buildRouteBrief>[0]

async function geminiText(prompt: string): Promise<{ text: string; model: string }> {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new Error('GEMINI_API_KEY no configurada')
  const models = [...new Set([process.env.GEMINI_MODEL || 'gemini-3.8-flash', process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.6-flash'])]
  const errors: string[] = []
  for (const model of models) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: ROUTE_SYSTEM_PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 2048 },
        }),
        signal: AbortSignal.timeout(20_000),
      })
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status} (${model})`)
      const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] }
      const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('').trim() ?? ''
      if (!text) throw new Error(`Gemini sin contenido (${model})`)
      return { text, model }
    } catch (e) {
      errors.push(e instanceof Error ? e.message : 'error')
    }
  }
  throw new Error(errors.join(' | '))
}

async function claudeText(prompt: string): Promise<{ text: string; model: string }> {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY no configurada')
  const model = process.env.ANTHROPIC_MODEL || 'claude-opus-5-5'
  const client = new Anthropic({ timeout: 30_000, maxRetries: 1 })
  const res = await client.messages.create({ model, max_tokens: 1024, system: ROUTE_SYSTEM_PROMPT, messages: [{ role: 'user', content: prompt }] })
  const text = res.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim()
  if (!text) throw new Error(`Claude sin texto (${res.stop_reason})`)
  return { text, model }
}

/** Explica la ruta para el conductor. Nunca lanza error: sin IA responde con reglas. */
export async function explainRoute(brief: Brief): Promise<{ text: string; provider: string }> {
  const prompt = buildRouteBrief(brief)
  for (const [name, fn] of [['Gemini', geminiText], ['Claude', claudeText]] as const) {
    try {
      const r = await fn(prompt)
      return { text: r.text.slice(0, 2000), provider: `${name} (${r.model})` }
    } catch (e) {
      console.warn(`Explicación de ruta: ${name} no disponible`, e instanceof Error ? e.message : e)
    }
  }
  return { text: ruleExplanation(brief), provider: 'Reglas' }
}
