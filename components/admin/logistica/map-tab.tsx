// Pestaña «Mapa y rutas» de Entregas y Logística (servidor): carga las entregas del día y arma el espacio de trabajo del mapa.
import { prisma } from '@/lib/db'
import { ROUTE_SHIFTS } from '@/lib/catalogs'
import { colombiaDayRange, colombiaToday, getCapacity, getDepot } from '@/lib/logistics'
import { ActionDialog } from '@/components/admin/action-dialog'
import { LoadError } from '@/components/admin/module-ui'
import { MapWorkspace, type MapStop } from './map-workspace'

const hm = (d: Date | null) => (d ? new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false }).format(d) : null)

export async function MapTab({ canManage, fecha, jornada }: { canManage: boolean; fecha?: string; jornada?: string }) {
  const day = fecha && /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? fecha : colombiaToday()
  const shift = (ROUTE_SHIFTS as readonly string[]).includes(jornada ?? '') ? (jornada as string) : 'Mañana'
  const { from, to } = colombiaDayRange(day)

  let failed = false
  let data: Awaited<ReturnType<typeof load>> | null = null
  async function load() {
    return Promise.all([
      prisma.delivery.findMany({
        where: { scheduledFor: { gte: from, lt: to } },
        orderBy: [{ stopOrder: 'asc' }, { createdAt: 'asc' }],
        select: {
          id: true, status: true, address: true, city: true, neighborhood: true, lat: true, lng: true, geoSource: true,
          windowStart: true, windowEnd: true, weightKg: true, volumeM3: true, contactPhone: true, stopOrder: true, etaAt: true, incident: true,
          route: { select: { id: true, shift: true } },
          order: { select: { number: true, customer: { select: { name: true, type: true } }, items: { select: { quantity: true } } } },
        },
      }),
      prisma.deliveryRoute.findMany({
        where: { date: { gte: from, lt: to }, optimizer: { not: null } },
        select: { id: true, name: true, shift: true, distanceKm: true, durationMin: true, optimizer: true, optimizedAt: true, routeGeometry: true, aiNotes: true, vehicleCapacityKg: true, courier: true },
      }),
      getDepot(),
      getCapacity(),
      canManage
        ? prisma.order.findMany({
            where: {
              isHistorical: false,
              status: { in: ['PENDIENTE', 'CONFIRMADO', 'PREPARACION', 'DESPACHADO', 'PARCIAL'] },
              deliveries: { none: { status: { in: ['PROGRAMADA', 'EN_RUTA'] } } },
            },
            orderBy: { date: 'desc' },
            take: 100,
            select: { id: true, number: true, customer: { select: { name: true } } },
          })
        : Promise.resolve([]),
      prisma.delivery.count({ where: { OR: [{ lat: null }, { lng: null }], status: { in: ['PROGRAMADA', 'EN_RUTA'] } } }),
    ])
  }
  try {
    data = await load()
  } catch (e) {
    console.error('No se pudo cargar el mapa de entregas', e)
    failed = true
  }
  if (failed || !data) return <LoadError what="el mapa de entregas" />

  const [deliveries, routes, depot, cap, orders, missing] = data
  const route = routes.find((r) => r.shift === shift) ?? null
  let line: [number, number][] = []
  try {
    line = route?.routeGeometry ? (JSON.parse(route.routeGeometry) as [number, number][]) : []
  } catch { line = [] }

  const stops: MapStop[] = deliveries.map((d) => {
    const units = d.order.items.reduce((a, i) => a + i.quantity, 0) || 1
    return {
      id: d.id,
      number: d.order.number,
      customer: d.order.customer?.name ?? 'Venta directa',
      type: d.order.customer?.type === 'TALLER' ? 'Empresa' : 'Particular',
      status: d.status,
      address: d.address ?? '',
      barrio: d.neighborhood ?? '',
      city: d.city ?? '',
      lat: d.lat,
      lng: d.lng,
      geoSource: d.geoSource,
      window: d.windowStart || d.windowEnd ? `${d.windowStart ?? 'inicio'}–${d.windowEnd ?? 'fin'}` : 'Sin franja',
      weight: d.weightKg !== null ? `${Number(d.weightKg).toLocaleString('es-CO')} kg` : `${(units * 2).toLocaleString('es-CO')} kg (estimado)`,
      phone: d.contactPhone,
      seq: d.route?.id === route?.id ? d.stopOrder : null,
      routeShift: d.route?.shift ?? null,
      eta: hm(d.etaAt),
      incident: d.incident,
    }
  })

  return (
    <div className="space-y-4">
      <div className="surface-card flex flex-wrap items-end gap-3 p-4">
        <form className="flex flex-wrap items-end gap-3" action="/admin/logistica">
          <input type="hidden" name="vista" value="mapa" />
          <label className="text-xs font-medium">
            Fecha
            <input type="date" name="fecha" defaultValue={day} className="mt-1 block h-9 rounded-lg border border-input bg-background px-2 text-sm" />
          </label>
          <label className="text-xs font-medium">
            Jornada
            <select name="jornada" defaultValue={shift} className="mt-1 block h-9 rounded-lg border border-input bg-background px-2 text-sm">
              {ROUTE_SHIFTS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <button type="submit" className="h-9 rounded-lg border px-3 text-sm font-medium hover:bg-muted">Ver</button>
        </form>
        {canManage && (
          <div className="ml-auto flex flex-wrap gap-2">
            <ActionDialog
              label="Programar entrega"
              title="Programar entrega de un pedido"
              description="La dirección se ubica en el mapa automáticamente; si no se encuentra, se usa el centro del barrio y usted ajusta el pin. Municipio, barrio y teléfono se toman del cliente si los deja vacíos."
              endpoint="/api/logistica/entregas"
              icon="truck"
              fields={[
                { name: 'orderId', label: 'Pedido', type: 'select', required: true, full: true, options: orders.map((o) => ({ value: o.id, label: `${o.number} · ${o.customer?.name ?? 'Venta directa'}` })), hint: orders.length ? undefined : 'No hay pedidos nuevos sin entrega. Cree o confirme un pedido en Ventas y Pedidos.' },
                { name: 'date', label: 'Fecha de entrega', type: 'date', required: true, defaultValue: day },
                { name: 'contactPhone', label: 'Teléfono de contacto', type: 'tel' },
                { name: 'address', label: 'Dirección', required: true, full: true, placeholder: 'Calle 30 # 65-20' },
                { name: 'city', label: 'Municipio', placeholder: 'Medellín' },
                { name: 'neighborhood', label: 'Barrio', placeholder: 'Belén' },
                { name: 'windowStart', label: 'Recibe desde (HH:MM)', placeholder: '08:00' },
                { name: 'windowEnd', label: 'Recibe hasta (HH:MM)', placeholder: '12:00' },
                { name: 'weightKg', label: 'Peso (kg)', placeholder: '12,5', hint: 'Si lo deja vacío se estiman 2 kg por unidad.' },
                { name: 'volumeM3', label: 'Volumen (m³)', placeholder: '0,05', hint: 'Si lo deja vacío se estiman 0,01 m³ por unidad.' },
                { name: 'notes', label: 'Indicaciones', type: 'textarea', full: true },
              ]}
              submitLabel="Programar entrega"
            />
            <ActionDialog
              label="Bodega y vehículo"
              title="Punto de salida y capacidad"
              description={`Salida actual: ${depot.nombre}${depot.direccion ? `, ${depot.direccion}` : ''}. Capacidad: ${cap.kg} kg y ${cap.m3} m³.`}
              endpoint="/api/logistica/bodega"
              method="PATCH"
              icon="package"
              variant="outline"
              fields={[
                { name: 'nombre', label: 'Nombre', required: true, defaultValue: depot.nombre },
                { name: 'direccion', label: 'Dirección', required: true, defaultValue: depot.direccion, full: true },
                { name: 'ciudad', label: 'Municipio', defaultValue: 'Medellín' },
                { name: 'barrio', label: 'Barrio' },
                { name: 'capacidadKg', label: 'Capacidad (kg)', type: 'number', min: 1, defaultValue: String(cap.kg) },
                { name: 'capacidadM3', label: 'Capacidad (m³)', defaultValue: String(cap.m3).replace('.', ',') },
              ]}
              submitLabel="Guardar"
            />
          </div>
        )}
      </div>

      <MapWorkspace
        day={day}
        shift={shift}
        canManage={canManage}
        depot={depot}
        stops={stops}
        line={line}
        missing={missing}
        route={route ? { id: route.id, distanceKm: route.distanceKm, durationMin: route.durationMin, optimizer: route.optimizer, aiNotes: route.aiNotes, capacityKg: route.vehicleCapacityKg !== null ? Number(route.vehicleCapacityKg) : cap.kg, courier: route.courier } : null}
        capacityKg={cap.kg}
      />
      <p className="text-xs text-muted-foreground">
        Mapa © colaboradores de OpenStreetMap. Ubicación por dirección con Nominatim; si no se encuentra, se usa el centro del barrio (aproximado) y el pin se puede mover.
        La IA solo recibe tipo de cliente, barrio, franja, hora y peso: nunca nombres, teléfonos ni direcciones.
      </p>
    </div>
  )
}
