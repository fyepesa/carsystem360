// Pestaña «Reparto»: las entregas del día en orden de ruta, pensada para el celular de quien entrega.
import { MapPin, Navigation, Phone } from 'lucide-react'
import { prisma } from '@/lib/db'
import { formatDate, formatTime } from '@/lib/format'
import { STATUS_LABEL, colombiaDayRange, colombiaToday } from '@/lib/logistics'
import { ActionDialog } from '@/components/admin/action-dialog'
import { LoadError, Pill, type PillTone } from '@/components/admin/module-ui'
import { CloseDelivery } from './close-delivery'

const TONE: Record<string, PillTone> = { PROGRAMADA: 'electric', EN_RUTA: 'orange', ENTREGADA: 'turquoise', FALLIDA: 'red' }
const OPEN = ['PROGRAMADA', 'EN_RUTA']
const linkClass = 'inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-lg border px-3 text-sm font-medium hover:bg-muted'

function load(day: string) {
  const { from, to } = colombiaDayRange(day)
  return prisma.delivery.findMany({
    where: { scheduledFor: { gte: from, lt: to } },
    orderBy: [{ route: { departure: 'asc' } }, { stopOrder: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }],
    select: {
      id: true, status: true, address: true, neighborhood: true, city: true, lat: true, lng: true, geoSource: true, windowStart: true, windowEnd: true,
      contactPhone: true, notes: true, stopOrder: true, etaAt: true, receivedBy: true, incident: true, deliveredAt: true, courier: true, route: { select: { shift: true, courier: true } },
      order: { select: { number: true, status: true, customer: { select: { name: true } }, items: { select: { quantity: true } } } },
    },
  })
}

/** Lleva al punto exacto del mapa si se corrigió a mano o salió de la dirección; si es aproximado, busca la dirección. */
function directions(d: { lat: number | null; lng: number | null; geoSource: string | null; address: string | null; city: string | null }) {
  const exact = d.lat !== null && d.lng !== null && (d.geoSource === 'MANUAL' || d.geoSource === 'DIRECCION' || !d.address)
  const to = exact ? `${d.lat},${d.lng}` : [d.address, d.city, 'Colombia'].filter(Boolean).join(', ')
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(to)}`
}

export async function RepartoTab({ canManage, fecha }: { canManage: boolean; fecha?: string }) {
  const day = fecha && /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? fecha : colombiaToday()
  let rows: Awaited<ReturnType<typeof load>>
  try {
    rows = await load(day)
  } catch (e) {
    console.error('No se pudo cargar el reparto', e)
    return <LoadError what="las entregas" />
  }
  const open = rows.filter((d) => OPEN.includes(d.status))
  const closed = rows.filter((d) => !OPEN.includes(d.status))

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <form action="/admin/logistica" className="flex items-end gap-2">
        <input type="hidden" name="vista" value="reparto" />
        <label className="flex-1 text-xs font-medium">Fecha<input type="date" name="fecha" defaultValue={day} className="mt-1 block h-11 w-full rounded-lg border border-input bg-background px-3 text-base" /></label>
        <button type="submit" className="h-11 rounded-lg border px-4 text-sm font-medium hover:bg-muted">Ver</button>
      </form>
      <h2 className="font-semibold">{open.length ? `Por entregar (${open.length})` : rows.length ? 'Todas las entregas del día están cerradas' : 'No hay entregas para este día'}</h2>
      <ol className="space-y-3">
        {open.map((d, n) => {
          const phone = d.contactPhone && !d.contactPhone.includes('*') ? d.contactPhone.replace(/[^\d+]/g, '') : ''
          const waiting = ['PENDIENTE', 'CONFIRMADO', 'PREPARACION'].includes(d.order.status)
          const courier = d.courier ?? d.route?.courier
          return (
            <li key={d.id} className="surface-card space-y-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold">{d.stopOrder ?? n + 1}. {d.order.customer?.name ?? 'Venta directa'}</p>
                  <p className="text-xs text-muted-foreground">{d.order.number} · {d.order.items.reduce((s, i) => s + i.quantity, 0)} unidad(es){courier ? ` · ${courier}` : ''}</p>
                </div>
                <Pill tone={TONE[d.status] ?? 'muted'}>{STATUS_LABEL[d.status] ?? d.status}</Pill>
              </div>
              <p className="flex items-start gap-2 text-sm"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-electric" /><span>{[d.address, d.neighborhood, d.city].filter(Boolean).join(', ') || 'Sin dirección'}</span></p>
              {(d.windowStart || d.windowEnd || d.etaAt) && <p className="text-sm text-muted-foreground">{[(d.windowStart || d.windowEnd) && `Recibe entre ${d.windowStart ?? 'el inicio'} y ${d.windowEnd ?? 'el cierre'}`, d.etaAt && `llegada estimada ${formatTime(d.etaAt)}`].filter(Boolean).join(' · ')}</p>}
              {d.notes && <p className="rounded-lg bg-muted/60 px-3 py-2 text-sm">{d.notes}</p>}
              <div className="flex gap-2">
                <a href={directions(d)} target="_blank" rel="noopener noreferrer" className={linkClass}><Navigation className="h-4 w-4" /> Cómo llegar</a>
                {phone && <a href={`tel:${phone}`} className={linkClass}><Phone className="h-4 w-4" /> Llamar</a>}
              </div>
              {waiting ? (
                <p className="text-sm font-medium text-orange-700 dark:text-orange-300">Bodega aún no ha despachado este pedido.</p>
              ) : canManage && (
                <div className="flex flex-wrap gap-2">
                  {d.status === 'PROGRAMADA' && <ActionDialog label="Salir a entregar" title={`Salir a entregar ${d.order.number}`} endpoint={`/api/logistica/entregas/${d.id}`} method="PATCH" fixed={{ status: 'EN_RUTA' }} fields={[]} icon="truck" variant="outline" size="lg" className="w-full" submitLabel="Marcar en ruta" />}
                  <CloseDelivery id={d.id} large />
                </div>
              )}
            </li>
          )
        })}
      </ol>
      {closed.length > 0 && (
        <section>
          <h2 className="mb-2 font-semibold">Cerradas ({closed.length})</h2>
          <ul className="space-y-2">
            {closed.map((d) => (
              <li key={d.id} className="surface-card flex items-start justify-between gap-3 p-3 text-sm">
                <div><p className="font-medium">{d.order.number} · {d.order.customer?.name ?? 'Venta directa'}</p><p className="text-xs text-muted-foreground">{d.status === 'ENTREGADA' ? [d.receivedBy && `Recibió: ${d.receivedBy}`, d.deliveredAt && `${formatDate(d.deliveredAt)}, ${formatTime(d.deliveredAt)}`].filter(Boolean).join(' · ') : d.incident}</p></div>
                <Pill tone={TONE[d.status] ?? 'muted'}>{STATUS_LABEL[d.status] ?? d.status}</Pill>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
