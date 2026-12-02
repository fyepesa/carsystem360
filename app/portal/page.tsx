import { UserRound, FileText, ShoppingBag, MapPin, Phone, Mail, CalendarDays, AlertTriangle, MessageSquare } from 'lucide-react'
import { prisma } from '@/lib/db'
import { requireCustomer } from '@/lib/authz'
import { formatCOP, formatDate } from '@/lib/format'
import { PQR_TYPES, opts } from '@/lib/catalogs'
import { ActionDialog } from '@/components/admin/action-dialog'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Mi portal' }

const QUOTE_STATUS: Record<string, string> = {
  NUEVA: 'Nueva', EN_REVISION: 'En revisión', PENDIENTE_INFO: 'Pendiente de información', COTIZADA: 'Cotizada',
  ENVIADA: 'Enviada', EN_SEGUIMIENTO: 'En seguimiento', ACEPTADA: 'Aceptada', RECHAZADA: 'Rechazada',
  VENCIDA: 'Vencida', CONVERTIDA: 'Convertida en pedido',
}
const ORDER_STATUS: Record<string, string> = {
  PENDIENTE: 'Pendiente', CONFIRMADO: 'Confirmado', PREPARACION: 'En preparación', DESPACHADO: 'Despachado',
  ENTREGADO: 'Entregado', PARCIAL: 'Entrega parcial', CANCELADO: 'Cancelado', DEVUELTO: 'Devuelto', HISTORICO: 'Histórico',
}

export default async function PortalPage() {
  const user = await requireCustomer()
  const customer = user.customerId
    ? await prisma.customer.findUnique({
        where: { id: user.customerId },
        select: {
          code: true, name: true, type: true, phone: true, email: true, city: true, zone: true, registeredAt: true,
          quotations: { select: { id: true, number: true, date: true, status: true, total: true, channel: true }, orderBy: { date: 'desc' }, take: 20 },
          orders: { select: { id: true, number: true, date: true, status: true, total: true }, orderBy: { date: 'desc' }, take: 20 },
          interactions: {
            where: { channel: 'Portal web' },
            select: { id: true, code: true, occurredAt: true, reason: true, status: true, result: true },
            orderBy: { occurredAt: 'desc' },
            take: 10,
          },
          requests: { select: { id: true, code: true, date: true, type: true, status: true, resolution: true }, orderBy: { date: 'desc' }, take: 10 },
        },
      })
    : null

  if (!customer) {
    return (
      <div className="surface-card flex items-start gap-3 p-6">
        <AlertTriangle className="mt-0.5 h-5 w-5 text-orange" />
        <div>
          <h1 className="font-semibold">Su cuenta aún no está vinculada a una ficha de cliente</h1>
          <p className="mt-1 text-sm text-muted-foreground">Comuníquese con Carsystem Repuestos para completar la vinculación.</p>
        </div>
      </div>
    )
  }

  const quotes = customer.quotations ?? []
  const orders = customer.orders ?? []
  const totalOrders = orders.reduce((s: number, o: { total: unknown }) => s + Number(o?.total ?? 0), 0)
  const myRequests = [
    ...(customer.interactions ?? []).map((i) => ({ id: i.id, code: i.code, date: i.occurredAt, kind: i.reason, open: i.status === 'ABIERTA', answer: i.result })),
    ...(customer.requests ?? []).map((r) => ({ id: r.id, code: r.code, date: r.date, kind: r.type, open: r.status === 'ABIERTA', answer: r.resolution })),
  ].sort((a, b) => b.date.getTime() - a.date.getTime())

  return (
    <div className="space-y-6">
      <header>
        <p className="text-sm font-medium text-electric">Portal de clientes</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">Hola, {customer.name}</h1>
        <p className="mt-1 text-sm text-muted-foreground">Consulte sus datos, cotizaciones y pedidos con Carsystem Repuestos.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <ActionDialog
            label="Solicitar cotización"
            title="Solicitar cotización"
            description="Indique los repuestos que necesita y los datos del vehículo (marca, línea, modelo y motor). Un asesor le responderá."
            endpoint="/api/portal/solicitudes"
            fixed={{ kind: 'COTIZACION' }}
            icon="send"
            fields={[{ name: 'description', label: 'Repuestos y vehículo', type: 'textarea', required: true, placeholder: 'Ej.: Pastillas de freno delanteras para Chevrolet Spark GT 2018' }]}
            submitLabel="Enviar solicitud"
          />
          <ActionDialog
            label="Radicar PQR"
            title="Radicar petición, queja, reclamo o garantía"
            description="Le responderemos en un plazo máximo de 15 días."
            endpoint="/api/portal/solicitudes"
            fixed={{ kind: 'PQR' }}
            icon="clipboard"
            variant="outline"
            fields={[
              { name: 'type', label: 'Tipo', type: 'select', required: true, options: opts(PQR_TYPES), full: true },
              { name: 'description', label: 'Descripción', type: 'textarea', required: true },
            ]}
            submitLabel="Radicar"
          />
        </div>
      </header>

      <div className="grid gap-4 sm:grid-cols-3">
        {[
          { label: 'Cotizaciones', value: String(quotes.length), icon: FileText, tone: 'text-electric' },
          { label: 'Pedidos', value: String(orders.length), icon: ShoppingBag, tone: 'text-turquoise' },
          { label: 'Total comprado', value: formatCOP(totalOrders), icon: ShoppingBag, tone: 'text-orange' },
        ].map((k) => (
          <div key={k.label} className="surface-card p-5">
            <k.icon className={`h-5 w-5 ${k.tone}`} />
            <p className="mt-3 text-2xl font-bold">{k.value}</p>
            <p className="text-sm text-muted-foreground">{k.label}</p>
          </div>
        ))}
      </div>

      <section className="surface-card p-5">
        <h2 className="mb-4 flex items-center gap-2 font-semibold"><UserRound className="h-4 w-4 text-electric" /> Mis datos</h2>
        <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div><dt className="text-muted-foreground">Código</dt><dd className="font-medium">{customer.code}</dd></div>
          <div><dt className="text-muted-foreground">Tipo</dt><dd className="font-medium">{customer.type === 'TALLER' ? 'Taller' : 'Particular'}</dd></div>
          <div><dt className="flex items-center gap-1 text-muted-foreground"><Phone className="h-3.5 w-3.5" /> Teléfono</dt><dd className="font-medium"><span suppressHydrationWarning>{customer.phone ?? 'No registrado'}</span></dd></div>
          <div><dt className="flex items-center gap-1 text-muted-foreground"><Mail className="h-3.5 w-3.5" /> Correo</dt><dd className="font-medium"><span suppressHydrationWarning>{customer.email ?? 'No registrado'}</span></dd></div>
          <div><dt className="flex items-center gap-1 text-muted-foreground"><MapPin className="h-3.5 w-3.5" /> Ciudad / zona</dt><dd className="font-medium">{customer.city ?? 'No registrada'} · {customer.zone ?? 'No registrada'}</dd></div>
          <div><dt className="flex items-center gap-1 text-muted-foreground"><CalendarDays className="h-3.5 w-3.5" /> Cliente desde</dt><dd className="font-medium">{formatDate(customer.registeredAt)}</dd></div>
        </dl>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="surface-card p-5">
          <h2 className="mb-3 flex items-center gap-2 font-semibold"><FileText className="h-4 w-4 text-electric" /> Mis cotizaciones</h2>
          <ul className="space-y-2">
            {quotes.map((q) => (
              <li key={q.id} className="flex items-center justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2 text-sm">
                <div>
                  <p className="font-medium">{q.number}</p>
                  <p className="text-xs text-muted-foreground">{formatDate(q.date)} · {q.channel}</p>
                </div>
                <div className="text-right">
                  <p className="font-medium">{formatCOP(Number(q.total))}</p>
                  <p className="text-xs text-muted-foreground">{QUOTE_STATUS[q.status] ?? q.status}</p>
                </div>
              </li>
            ))}
            {quotes.length === 0 && <li className="text-sm text-muted-foreground">Aún no tiene cotizaciones.</li>}
          </ul>
        </section>
        <section className="surface-card p-5">
          <h2 className="mb-3 flex items-center gap-2 font-semibold"><ShoppingBag className="h-4 w-4 text-turquoise" /> Mis pedidos</h2>
          <ul className="space-y-2">
            {orders.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2 text-sm">
                <div>
                  <p className="font-medium">{o.number}</p>
                  <p className="text-xs text-muted-foreground">{formatDate(o.date)}</p>
                </div>
                <div className="text-right">
                  <p className="font-medium">{formatCOP(Number(o.total))}</p>
                  <p className="text-xs text-muted-foreground">{ORDER_STATUS[o.status] ?? o.status}</p>
                </div>
              </li>
            ))}
            {orders.length === 0 && <li className="text-sm text-muted-foreground">Aún no tiene pedidos.</li>}
          </ul>
        </section>
      </div>

      <section className="surface-card p-5">
        <h2 className="mb-3 flex items-center gap-2 font-semibold"><MessageSquare className="h-4 w-4 text-orange" /> Mis solicitudes y PQR</h2>
        <ul className="space-y-2">
          {myRequests.map((r) => (
            <li key={r.id} className="flex items-start justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2 text-sm">
              <div>
                <p className="font-medium">{r.code} · {r.kind}</p>
                <p className="text-xs text-muted-foreground">{formatDate(r.date)}{r.answer ? ` · Respuesta: ${r.answer}` : ''}</p>
              </div>
              <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.open ? 'bg-orange/10 text-orange-dark dark:text-orange-light' : 'bg-turquoise/10 text-turquoise dark:text-teal-300'}`}>
                {r.open ? 'En trámite' : 'Cerrada'}
              </span>
            </li>
          ))}
          {myRequests.length === 0 && <li className="text-sm text-muted-foreground">Aún no ha enviado solicitudes ni PQR.</li>}
        </ul>
      </section>
    </div>
  )
}
