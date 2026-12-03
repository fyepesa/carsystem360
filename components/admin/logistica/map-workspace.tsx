'use client'

// Mapa (Leaflet + OpenStreetMap), lista de paradas y acciones de la ruta. Todo se vuelve a validar en la API.
import 'leaflet/dist/leaflet.css'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Bot, CheckCircle2, LocateFixed, MapPin, Route, Truck, XCircle } from 'lucide-react'
import type { Map as LeafletMap, LayerGroup } from 'leaflet'
import { Button } from '@/components/ui/button'

export interface MapStop {
  id: string
  number: string
  customer: string
  type: 'Empresa' | 'Particular'
  status: string
  address: string
  barrio: string
  city: string
  lat: number | null
  lng: number | null
  geoSource: string | null
  window: string
  weight: string
  phone: string | null
  seq: number | null
  routeShift: string | null
  eta: string | null
  incident: string | null
}

interface RouteInfo { id: string; distanceKm: number | null; durationMin: number | null; optimizer: string | null; aiNotes: string | null; capacityKg: number; courier: string | null }

const STATUS: Record<string, { label: string; color: string }> = {
  PROGRAMADA: { label: 'Pendiente', color: '#2563eb' },
  EN_RUTA: { label: 'En ruta', color: '#d97706' },
  ENTREGADA: { label: 'Entregada', color: '#16a34a' },
  FALLIDA: { label: 'Fallida', color: '#dc2626' },
}
const GEO: Record<string, string> = { DIRECCION: 'por dirección', BARRIO: 'aprox. por barrio', CIUDAD: 'aprox. por municipio', MANUAL: 'ajustada a mano' }
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export function MapWorkspace({
  day, shift, canManage, depot, stops, line, missing, route, capacityKg,
}: {
  day: string
  shift: string
  canManage: boolean
  depot: { nombre: string; direccion: string; lat: number; lng: number }
  stops: MapStop[]
  line: [number, number][]
  missing: number
  route: RouteInfo | null
  capacityKg: number
}) {
  const router = useRouter()
  const box = useRef<HTMLDivElement>(null)
  const mapRef = useRef<LeafletMap | null>(null)
  const layerRef = useRef<LayerGroup | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [courier, setCourier] = useState(route?.courier ?? '')
  const [failId, setFailId] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  // Explicación recién pedida; si no hay, la guardada en la ruta.
  const [fresh, setFresh] = useState<{ routeId: string; text: string } | null>(null)
  const notes = fresh && fresh.routeId === route?.id ? fresh.text : route?.aiNotes ?? ''

  async function call(key: string, url: string, method: 'POST' | 'PATCH', payload?: object) {
    setBusy(key)
    try {
      const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: payload ? JSON.stringify(payload) : undefined })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error ?? 'No se pudo completar la acción.')
        return null
      }
      toast.success(data.message ?? 'Listo.')
      router.refresh()
      return data
    } catch {
      toast.error('Sin conexión con el servidor. Intente de nuevo.')
      return null
    } finally {
      setBusy(null)
    }
  }

  // Mapa: se crea una vez y se redibujan las capas cuando cambian los datos.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const L = (await import('leaflet')).default
      if (cancelled || !box.current) return
      if (!mapRef.current) {
        mapRef.current = L.map(box.current, { scrollWheelZoom: false }).setView([depot.lat, depot.lng], 12)
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        }).addTo(mapRef.current)
      }
      const map = mapRef.current
      layerRef.current?.remove()
      const layer = L.layerGroup().addTo(map)
      layerRef.current = layer

      const pts: [number, number][] = [[depot.lat, depot.lng]]
      L.marker([depot.lat, depot.lng], {
        icon: L.divIcon({ className: '', html: '<div style="background:#0f172a;color:#fff;border-radius:6px;padding:2px 6px;font:600 11px system-ui;white-space:nowrap;box-shadow:0 1px 4px #0006;text-align:center">Bodega</div>', iconSize: [56, 20], iconAnchor: [28, 10] }),
        keyboard: false,
      })
        .bindPopup(`<b>${esc(depot.nombre)}</b><br>${esc(depot.direccion)}`)
        .addTo(layer)

      if (line.length > 1) L.polyline(line, { color: '#2563eb', weight: 4, opacity: 0.75 }).addTo(layer)

      for (const s of stops) {
        if (s.lat === null || s.lng === null) continue
        pts.push([s.lat, s.lng])
        const color = STATUS[s.status]?.color ?? '#64748b'
        const label = s.seq ?? '•'
        const m = L.marker([s.lat, s.lng], {
          draggable: canManage && (s.status === 'PROGRAMADA' || s.status === 'EN_RUTA'),
          title: `Pedido ${s.number}`,
          icon: L.divIcon({
            className: '',
            html: `<div style="background:${color};color:#fff;width:28px;height:28px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 1px 4px #0006"><span style="transform:rotate(45deg);font:700 12px system-ui">${label}</span></div>`,
            iconSize: [28, 28],
            iconAnchor: [14, 28],
            popupAnchor: [0, -26],
          }),
        })
        m.bindPopup(
          `<b>${s.seq ? `Parada ${s.seq} · ` : ''}Pedido ${esc(s.number)}</b><br>${esc(s.customer)} (${s.type})<br>${esc(s.address)}${s.barrio ? `, ${esc(s.barrio)}` : ''}${s.city ? `, ${esc(s.city)}` : ''}<br>Franja: ${esc(s.window)}${s.eta ? ` · Llegada ${s.eta}` : ''}<br>${esc(s.weight)}${s.phone ? ` · Tel. ${esc(s.phone)}` : ''}<br><i>Ubicación ${GEO[s.geoSource ?? ''] ?? 'sin dato'}${canManage ? '. Arrastre el pin para corregirla.' : ''}</i>`,
        )
        m.on('dragend', async () => {
          const p = m.getLatLng()
          await call(`pin-${s.id}`, `/api/logistica/entregas/${s.id}`, 'PATCH', { lat: Math.round(p.lat * 1e6) / 1e6, lng: Math.round(p.lng * 1e6) / 1e6 })
        })
        m.addTo(layer)
      }
      if (pts.length > 1) map.fitBounds(L.latLngBounds(pts), { padding: [30, 30], maxZoom: 15 })
      setTimeout(() => map.invalidateSize(), 50)
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stops, line, depot.lat, depot.lng, canManage])

  useEffect(() => () => { mapRef.current?.remove(); mapRef.current = null }, [])

  const inRoute = stops.filter((s) => s.seq !== null).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
  const others = stops.filter((s) => s.seq === null)
  const loadKg = inRoute.reduce((a, s) => a + (parseFloat(s.weight.replace(/\./g, '').replace(',', '.')) || 0), 0)

  const StopRow = (s: MapStop) => (
    <li key={s.id} className="rounded-lg border border-border p-3 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold text-white" style={{ background: STATUS[s.status]?.color ?? '#64748b' }}>{s.seq ?? '•'}</span>
        <span className="font-semibold">{s.number}</span>
        <span className="text-muted-foreground">{s.customer} · {s.type}</span>
        <span className="ml-auto rounded-full border px-2 py-0.5">{STATUS[s.status]?.label ?? s.status}</span>
      </div>
      <p className="mt-1 text-muted-foreground">
        {s.address}{s.barrio ? `, ${s.barrio}` : ''}{s.city ? `, ${s.city}` : ''} · Franja {s.window}{s.eta ? ` · Llega ${s.eta}` : ''} · {s.weight}
        {s.lat === null ? ' · Sin ubicación' : ''}
        {s.seq === null && s.routeShift && s.routeShift !== shift ? ` · En la ruta de la ${s.routeShift.toLowerCase()}` : ''}
        {s.incident ? ` · Motivo: ${s.incident}` : ''}
      </p>
      {canManage && (s.status === 'PROGRAMADA' || s.status === 'EN_RUTA') && (
        <div className="mt-2 flex flex-wrap gap-2">
          {s.status === 'PROGRAMADA' && (
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => call(`st-${s.id}`, `/api/logistica/entregas/${s.id}`, 'PATCH', { status: 'EN_RUTA' })}>
              <Truck className="mr-1 h-3.5 w-3.5" /> En ruta
            </Button>
          )}
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => call(`st-${s.id}`, `/api/logistica/entregas/${s.id}`, 'PATCH', { status: 'ENTREGADA' })}>
            <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Entregada
          </Button>
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => { setFailId(failId === s.id ? null : s.id); setReason('') }}>
            <XCircle className="mr-1 h-3.5 w-3.5" /> Fallida
          </Button>
          {failId === s.id && (
            <span className="flex w-full flex-wrap gap-2">
              <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="Motivo: no había quien recibiera, dirección errada…" aria-label="Motivo de la entrega fallida" className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2" />
              <Button size="sm" variant="destructive" disabled={!!busy || reason.trim().length < 3} onClick={async () => { if (await call(`st-${s.id}`, `/api/logistica/entregas/${s.id}`, 'PATCH', { status: 'FALLIDA', incident: reason.trim() })) setFailId(null) }}>
                Confirmar
              </Button>
            </span>
          )}
        </div>
      )}
    </li>
  )

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="surface-card overflow-hidden p-0">
        <div ref={box} className="h-[420px] w-full sm:h-[560px]" role="region" aria-label="Mapa de entregas" />
      </div>

      <div className="space-y-4">
        <div className="surface-card space-y-3 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold"><Route className="h-4 w-4 text-electric" /> Ruta de la {shift.toLowerCase()} · {day}</p>
          {route?.optimizer ? (
            <p className="text-xs text-muted-foreground">
              {inRoute.length} parada(s) · {route.distanceKm ?? 0} km · {route.durationMin ?? 0} min · carga {Math.round(loadKg * 10) / 10} de {route.capacityKg} kg
              <br />Calculada con {route.optimizer}{route.courier ? ` · Conductor: ${route.courier}` : ''}
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">Aún no se ha optimizado esta jornada. Capacidad del vehículo: {capacityKg} kg.</p>
          )}
          {canManage && (
            <div className="flex flex-wrap gap-2">
              <input value={courier} onChange={(e) => setCourier(e.target.value)} maxLength={80} placeholder="Conductor (opcional)" aria-label="Conductor" className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-background px-2 text-sm" />
              <Button size="sm" disabled={!!busy || !stops.length} onClick={() => { setFresh(null); call('opt', '/api/logistica/optimizar', 'POST', { date: day, shift, courier: courier.trim() || undefined }) }}>
                <Route className="mr-1 h-4 w-4" /> {busy === 'opt' ? 'Calculando…' : 'Optimizar ruta'}
              </Button>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {route?.optimizer && (
              <Button size="sm" variant="outline" disabled={!!busy} onClick={async () => { const d = await call('ai', `/api/logistica/rutas/${route.id}/explicar`, 'POST'); if (d?.text) setFresh({ routeId: route.id, text: `${d.text}\n\n— ${d.provider}` }) }}>
                <Bot className="mr-1 h-4 w-4" /> {busy === 'ai' ? 'Pensando…' : 'Explicar con IA'}
              </Button>
            )}
            {canManage && missing > 0 && (
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => call('geo', '/api/logistica/geocodificar', 'POST')}>
                <LocateFixed className="mr-1 h-4 w-4" /> {busy === 'geo' ? 'Ubicando…' : `Completar coordenadas (${missing})`}
              </Button>
            )}
          </div>
          {notes && <p className="whitespace-pre-line rounded-lg bg-muted p-3 text-xs leading-relaxed">{notes}</p>}
        </div>

        <div className="surface-card p-4">
          <p className="mb-2 flex items-center gap-2 text-sm font-semibold"><MapPin className="h-4 w-4 text-electric" /> Entregas del día ({stops.length})</p>
          {!stops.length && <p className="text-xs text-muted-foreground">No hay entregas programadas para este día.{canManage ? ' Use «Programar entrega».' : ''}</p>}
          <ol className="space-y-2">{inRoute.map(StopRow)}</ol>
          {others.length > 0 && (
            <>
              {inRoute.length > 0 && <p className="mb-2 mt-3 text-xs font-semibold text-muted-foreground">Fuera de esta ruta</p>}
              <ul className="space-y-2">{others.map(StopRow)}</ul>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
