import type { Metadata } from 'next'
import Link from 'next/link'
import { Info } from 'lucide-react'
import { requireStaff } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { can } from '@/lib/rbac'
import { formatDate, formatInt } from '@/lib/format'
import { ROUTE_SHIFTS, opts } from '@/lib/catalogs'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, ModuleHeader, Pill, RoleActions } from '@/components/admin/module-ui'
import { MapTab } from '@/components/admin/logistica/map-tab'
import { RepartoTab } from '@/components/admin/logistica/reparto-tab'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Entregas y Logística' }

const TABS = [
  { id: 'rutas', label: 'Rutas programadas' },
  { id: 'mapa', label: 'Mapa y rutas' },
  { id: 'reparto', label: 'Reparto' },
] as const

export default async function LogisticaPage({ searchParams }: { searchParams: Promise<{ vista?: string; fecha?: string; jornada?: string }> }) {
  const user = await requireStaff('logistics.view', '/admin/logistica')
  const canManage = can(user, 'logistics.manage')
  const sp = await searchParams
  const tab = sp.vista === 'mapa' ? 'mapa' : sp.vista === 'reparto' ? 'reparto' : 'rutas'
  const nav = (
    <nav aria-label="Vistas de Entregas y Logística" className="flex flex-wrap gap-2">
      {TABS.map((t) => (
        <Link
          key={t.id}
          href={t.id === 'rutas' ? '/admin/logistica' : `/admin/logistica?vista=${t.id}`}
          aria-current={tab === t.id ? 'page' : undefined}
          className={`rounded-full border px-4 py-1.5 text-sm font-medium transition ${tab === t.id ? 'border-transparent bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  )

  if (tab === 'reparto') {
    return (
      <div className="mx-auto max-w-6xl space-y-4 px-4 py-6 sm:px-6 lg:px-8">
        <ModuleHeader icon="Truck" title="Entregas y Logística" description="Entregas del día en orden de ruta, para el celular de quien entrega." />
        {nav}
        <RepartoTab canManage={canManage} fecha={sp.fecha} />
      </div>
    )
  }

  if (tab === 'mapa') {
    return (
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        <ModuleHeader icon="Truck" title="Entregas y Logística" description="Mapa de entregas georreferenciadas y ruta óptima por jornada." />
        {nav}
        <RoleActions
          items={[
            { label: 'Ver mapa y rutas', allowed: true },
            { label: 'Programar entregas, optimizar rutas y cambiar estados', allowed: canManage },
          ]}
        />
        <MapTab canManage={canManage} fecha={sp.fecha} jornada={sp.jornada} />
      </div>
    )
  }

  let routes: Awaited<ReturnType<typeof load>> = []
  let historic = 0
  let failed = false
  async function load() {
    return prisma.deliveryRoute.findMany({
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 100,
      select: { id: true, name: true, date: true, shift: true, departure: true, courier: true, status: true, _count: { select: { deliveries: true } } },
    })
  }
  try {
    ;[routes, historic] = await Promise.all([load(), prisma.order.count({ where: { status: 'HISTORICO' } })])
  } catch (e) {
    console.error('No se pudieron cargar las rutas', e)
    failed = true
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <ModuleHeader
        icon="Truck"
        title="Entregas y Logística"
        description="Programación de rutas de entrega."
        actions={
          canManage ? (
            <ActionDialog
              label="Programar ruta"
              title="Programar ruta de entrega"
              endpoint="/api/logistica/rutas"
              icon="truck"
              fields={[
                { name: 'name', label: 'Nombre de la ruta', required: true, full: true, placeholder: 'Ej.: Ruta Belén – Guayabal' },
                { name: 'date', label: 'Fecha', type: 'date', required: true },
                { name: 'shift', label: 'Jornada', type: 'select', required: true, options: opts(ROUTE_SHIFTS) },
                { name: 'departure', label: 'Punto de salida', required: true, full: true },
                { name: 'courier', label: 'Mensajero o conductor', full: true },
              ]}
              submitLabel="Programar ruta"
            />
          ) : undefined
        }
      />
      {nav}
      <RoleActions items={[{ label: 'Consultar rutas', allowed: true }, { label: 'Programar rutas', allowed: canManage }]} />
      <p className="surface-card flex items-start gap-2 p-4 text-sm text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-electric" />
        <span>
          Los {formatInt(historic)} pedidos cargados son históricos y no tienen entregas registradas en los archivos. Las entregas de los
          pedidos nuevos se programan, ubican en el mapa y ordenan en la pestaña Mapa y rutas.
        </span>
      </p>
      {failed ? (
        <LoadError what="las rutas" />
      ) : (
        <DataTable
          title={`Rutas (${routes.length})`}
          columns={['Ruta', 'Fecha', 'Jornada', 'Salida', 'Mensajero', 'Entregas', 'Estado']}
          empty="Aún no hay rutas programadas."
          rows={routes.map((r) => ({
            key: r.id,
            cells: [
              <span key="n" className="font-medium">{r.name}</span>,
              <span key="d" className="text-xs">{formatDate(r.date)}</span>,
              <span key="s" className="text-xs">{r.shift}</span>,
              <span key="o" className="text-xs">{r.departure}</span>,
              <span key="c" className="text-xs">{r.courier ?? 'Sin asignar'}</span>,
              formatInt(r._count.deliveries),
              <Pill key="st" tone={r.status === 'PROGRAMADA' ? 'electric' : 'muted'}>{r.status === 'PROGRAMADA' ? 'Programada' : r.status}</Pill>,
            ],
          }))}
        />
      )}
    </div>
  )
}
