import Link from 'next/link'
import { prisma } from '@/lib/db'
import { formatCOP, formatDateTime, formatInt } from '@/lib/format'
import { platformLabel } from '@/lib/canales/reglas'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill, type PillTone } from '@/components/admin/module-ui'

const INBOX: Record<string, { label: string; tone: PillTone }> = {
  RECIBIDO: { label: 'Recibido', tone: 'electric' },
  PROCESADO: { label: 'Procesado', tone: 'turquoise' },
  IGNORADO: { label: 'Sin cambios', tone: 'muted' },
  ERROR: { label: 'Con error', tone: 'red' },
}

/** Ventas y pedidos › Canales: avisos de las tiendas, errores para reintentar y pedidos recibidos. */
export async function CanalesTab({ canOperate, canConfigure }: { canOperate: boolean; canConfigure: boolean }) {
  return render(canOperate, canConfigure).catch((e: unknown) => {
    console.error('No se pudieron cargar los canales', e)
    return <LoadError what="los canales de venta (¿se aplicó la migración 2026-12-17-canales-venta.sql?)" />
  })
}

async function render(canOperate: boolean, canConfigure: boolean) {
  const [channels, events, orders, errorCount] = await Promise.all([
    prisma.salesChannel.findMany({ orderBy: { createdAt: 'asc' }, select: { id: true, name: true, code: true, platform: true, status: true, lastPullAt: true, lastSyncAt: true } }),
    prisma.webhookInbox.findMany({ orderBy: { createdAt: 'desc' }, take: 100, include: { channel: { select: { name: true } } } }),
    prisma.channelOrderLink.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { channel: { select: { name: true } }, order: { select: { number: true, status: true, paymentStatus: true, total: true, customer: { select: { name: true } } } } },
    }),
    prisma.webhookInbox.count({ where: { status: 'ERROR' } }),
  ])
  const orderNumbers = new Map((await prisma.order.findMany({ where: { id: { in: events.map((e) => e.orderId).filter((x): x is string => Boolean(x)) } }, select: { id: true, number: true } })).map((o) => [o.id, o.number]))

  if (!channels.length) {
    return (
      <section className="surface-card px-6 py-5 text-sm text-muted-foreground">
        No hay tiendas en línea conectadas.{' '}
        {canConfigure ? <Link href="/admin/configuracion?vista=canales" className="text-accent hover:underline">Conecte Shopify o WooCommerce en Configuración › Canales de venta.</Link> : 'Un administrador las conecta en Configuración › Canales de venta.'}
      </section>
    )
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {channels.map((c) => (
          <section key={c.id} className="surface-card space-y-2 px-5 py-4 text-sm">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold">{c.name}</p>
              <Pill tone={c.status === 'ACTIVO' ? 'turquoise' : 'muted'}>{platformLabel(c.platform)}</Pill>
            </div>
            <p className="text-xs text-muted-foreground">Pedidos conciliados: {c.lastPullAt ? formatDateTime(c.lastPullAt) : 'nunca'} · stock publicado: {c.lastSyncAt ? formatDateTime(c.lastSyncAt) : 'nunca'}</p>
            {canOperate && c.status === 'ACTIVO' && (
              <div className="flex flex-wrap gap-2">
                <ActionDialog label="Traer pedidos" title={`Traer pedidos de ${c.name}`} description="Se consultan los pedidos modificados en la tienda desde la última conciliación (máximo 7 días). No se duplican." endpoint={`/api/canales/${c.id}/traer`} fields={[]} icon="search" variant="outline" size="sm" submitLabel="Traer" />
                <ActionDialog label="Publicar stock" title={`Publicar stock en ${c.name}`} description="Se envía a la tienda el stock disponible de los productos vinculados." endpoint={`/api/canales/${c.id}/sincronizar`} fields={[]} icon="package" variant="outline" size="sm" submitLabel="Publicar" />
              </div>
            )}
          </section>
        ))}
      </div>

      <DataTable
        title={`Avisos de las tiendas (${formatInt(events.length)}${errorCount ? ` · ${formatInt(errorCount)} con error` : ''})`}
        subtitle="Cada aviso firmado se guarda una sola vez. Un aviso con error se puede reintentar después de corregir la causa (SKU, stock); el pedido nunca se duplica."
        columns={['Fecha', 'Canal', 'Evento', 'Estado', 'Resultado', 'Acciones']}
        minWidth={980}
        empty="Aún no han llegado avisos."
        rows={events.map((e) => {
          const st = INBOX[e.status] ?? { label: e.status, tone: 'muted' as PillTone }
          const num = e.orderId ? orderNumbers.get(e.orderId) : undefined
          return {
            key: e.id,
            cells: [
              <span key="f" className="whitespace-nowrap text-xs">{formatDateTime(e.createdAt)}</span>,
              <span key="c" className="text-xs">{e.channel?.name ?? '—'}</span>,
              <span key="t" className="font-mono text-xs">{e.topic}</span>,
              <div key="s" className="space-y-1"><Pill tone={st.tone}>{st.label}</Pill>{e.attempts > 1 && <p className="text-xs text-muted-foreground">{e.attempts} intentos</p>}</div>,
              <span key="r" className="text-xs">{e.status === 'ERROR' ? <span className="text-red-600">{e.lastError}</span> : num ? `Pedido ${num}` : '—'}</span>,
              canOperate && e.status === 'ERROR' ? (
                <ActionDialog key="a" label="Reintentar" title="Reintentar aviso" description={e.lastError ?? undefined} endpoint={`/api/canales/eventos/${e.id}`} fields={[]} icon="check" variant="outline" size="sm" submitLabel="Reintentar" />
              ) : <span key="a" />,
            ],
          }
        })}
      />

      <DataTable
        title={`Pedidos recibidos de las tiendas (${formatInt(orders.length)})`}
        subtitle="Al despachar uno de estos pedidos en Ventas y pedidos, se marca como enviado en la tienda."
        columns={['Pedido', 'Tienda', 'Cliente', 'Estado', 'Total', 'Envío en la tienda']}
        minWidth={900}
        empty="Aún no hay pedidos de tiendas en línea."
        rows={orders.map((l) => ({
          key: l.id,
          cells: [
            <span key="n" className="font-mono text-xs font-semibold">{l.order.number}</span>,
            <div key="t" className="text-xs"><p>{l.channel.name}</p><p className="text-muted-foreground">{l.externalNumber}</p></div>,
            <span key="c" className="text-xs">{l.order.customer?.name ?? '—'}</span>,
            <span key="s" className="text-xs">{l.order.status} · pago {l.order.paymentStatus.toLowerCase()}</span>,
            <span key="v" className="whitespace-nowrap text-xs font-semibold">{formatCOP(Number(l.order.total))}</span>,
            <span key="e" className="text-xs">{l.fulfilledAt ? `Enviado ${formatDateTime(l.fulfilledAt)}` : l.fulfillError ? <span className="text-red-600">{l.fulfillError}</span> : 'Pendiente de despacho'}</span>,
          ],
        }))}
      />
    </div>
  )
}
