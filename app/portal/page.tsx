import { UserRound, FileText, ShoppingBag, MapPin, Phone, Mail, CalendarDays, AlertTriangle, MessageSquare, Car, Wallet } from 'lucide-react'
import { prisma } from '@/lib/db'
import { requireCustomer } from '@/lib/authz'
import { formatCOP, formatDate } from '@/lib/format'
import { CUSTOMER_CHANNELS, PQR_TYPES, opts } from '@/lib/catalogs'
import { openOrdersOf } from '@/lib/credito'
import { evaluateCredit } from '@/lib/credito-rules'
import { ORDER_IN_PROGRESS, ORDER_LABEL, QUOTE_LABEL, REJECT_REASONS, deliveryLabel, quoteState } from '@/lib/portal'
import { DetailDialog } from '@/components/admin/detail-dialog'
import { OrderProgress } from '@/components/portal/order-progress'
import { ActionDialog } from '@/components/admin/action-dialog'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Mi portal' }

/** Documentos a la vista; los anteriores quedan plegados. */
const VISIBLE = 5

export default async function PortalPage() {
  const user = await requireCustomer()
  const [customer, open] = user.customerId ? await Promise.all([
    prisma.customer.findUnique({
        where: { id: user.customerId },
        select: {
          code: true, name: true, type: true, contactName: true, phone: true, email: true, city: true, zone: true, address: true, preferredChannel: true,
          registeredAt: true, creditDays: true, creditLimit: true, paymentTerms: true,
          vehicles: { select: { id: true, make: true, model: true, year: true, plate: true }, orderBy: { createdAt: 'desc' } },
          quotations: {
            where: { deletedAt: null }, orderBy: { date: 'desc' }, take: 20,
            select: { id: true, number: true, date: true, status: true, total: true, validUntil: true, isHistorical: true, _count: { select: { items: true } } },
          },
          orders: {
            orderBy: { date: 'desc' }, take: 20,
            select: {
              id: true, number: true, date: true, status: true, total: true, paidAmount: true, isHistorical: true, _count: { select: { items: true } },
              deliveries: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true, scheduledFor: true } },
            },
          },
          interactions: {
            where: { channel: 'Portal web' },
            select: { id: true, code: true, occurredAt: true, reason: true, status: true, result: true },
            orderBy: { occurredAt: 'desc' },
            take: 10,
          },
          requests: { select: { id: true, code: true, date: true, type: true, status: true, resolution: true }, orderBy: { date: 'desc' }, take: 10 },
        },
      }),
    openOrdersOf(prisma, user.customerId),
  ]) : [null, []]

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

  const waiting = (q: { status: string; validUntil: Date | null; isHistorical: boolean }) => Number(quoteState(q) === 'RESPONDER')
  // Primero las que esperan respuesta; el orden por fecha se conserva dentro de cada grupo.
  const quotes = [...customer.quotations].sort((a, b) => waiting(b) - waiting(a))
  const active = (o: { status: string }) => Number((ORDER_IN_PROGRESS as readonly string[]).includes(o.status))
  const orders = [...customer.orders].sort((a, b) => active(b) - active(a))
  const toAnswer = quotes.filter((q) => waiting(q)).length
  const inProgress = orders.filter((o) => active(o)).length
  const credit = evaluateCredit({ creditLimit: customer.creditLimit === null ? null : Number(customer.creditLimit), creditDays: customer.creditDays, paymentTerms: customer.paymentTerms, openOrders: open, newAmount: 0 })
  const myRequests = [
    ...(customer.interactions ?? []).map((i) => ({ id: i.id, code: i.code, date: i.occurredAt, kind: i.reason, open: i.status === 'ABIERTA', answer: i.result })),
    ...(customer.requests ?? []).map((r) => ({ id: r.id, code: r.code, date: r.date, kind: r.type, open: r.status === 'ABIERTA', answer: r.resolution })),
  ].sort((a, b) => b.date.getTime() - a.date.getTime())

  const quoteItem = (q: (typeof quotes)[number]) => {
    const state = quoteState(q)
    return (
      <li key={q.id} className="rounded-lg bg-muted/50 px-3 py-3 text-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-medium">{q.number}</p>
            <p className="text-xs text-muted-foreground">{formatDate(q.date)}{state === 'RESPONDER' && q.validUntil ? ` · válida hasta ${formatDate(q.validUntil)}` : ''}</p>
          </div>
          <div className="text-right">
            <p className="font-medium">{formatCOP(Number(q.total))}</p>
            <p className="text-xs text-muted-foreground">{state === 'VENCIDA' ? 'Vencida' : (QUOTE_LABEL[q.status] ?? q.status)}</p>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <DetailDialog title={`Cotización ${q.number}`} endpoint={`/api/portal/cotizaciones/${q.id}`} />
          {state === 'RESPONDER' && q._count.items > 0 && (
            <>
              <ActionDialog label="Aceptar" title={`Aceptar ${q.number}`} description={`Total: ${formatCOP(Number(q.total))}. Un asesor confirmará las existencias y su pedido.`} endpoint={`/api/portal/cotizaciones/${q.id}`} method="PATCH" fixed={{ respuesta: 'ACEPTAR', total: String(Number(q.total)) }} icon="check" size="sm" submitLabel="Aceptar cotización"
                fields={[{ name: 'nota', label: 'Comentario (opcional)', type: 'textarea', placeholder: 'Ej.: entregar en la mañana' }]} />
              <ActionDialog label="Rechazar" title={`Rechazar ${q.number}`} endpoint={`/api/portal/cotizaciones/${q.id}`} method="PATCH" fixed={{ respuesta: 'RECHAZAR' }} icon="power" variant="outline" size="sm" submitLabel="Rechazar cotización"
                fields={[{ name: 'motivo', label: '¿Por qué no le sirvió?', type: 'select', required: true, full: true, options: [...REJECT_REASONS] }, { name: 'nota', label: 'Comentario (opcional)', type: 'textarea' }]} />
            </>
          )}
          {state === 'VENCIDA' && q._count.items > 0 && (
            <ActionDialog label="Pedir actualización" title={`Actualizar ${q.number}`} description="Un asesor le enviará los mismos productos con precio vigente." endpoint="/api/portal/solicitudes" fixed={{ kind: 'REPETIR', origen: 'COTIZACION', id: q.id }} icon="send" size="sm" submitLabel="Enviar solicitud"
              fields={[{ name: 'description', label: 'Cambios (opcional)', type: 'textarea' }]} />
          )}
        </div>
      </li>
    )
  }

  const orderItem = (o: (typeof orders)[number]) => {
    const isActive = active(o) === 1
    const due = o.isHistorical || ['CANCELADO', 'DEVUELTO'].includes(o.status) ? 0 : Math.max(0, Number(o.total) - Number(o.paidAmount))
    const delivery = isActive ? o.deliveries[0] : undefined
    return (
      <li key={o.id} className="rounded-lg bg-muted/50 px-3 py-3 text-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-medium">{o.number}</p>
            <p className="text-xs text-muted-foreground">{formatDate(o.date)}</p>
          </div>
          <div className="text-right">
            <p className="font-medium">{formatCOP(Number(o.total))}</p>
            <p className="text-xs text-muted-foreground">{ORDER_LABEL[o.status] ?? o.status}{due > 0 ? ` · saldo ${formatCOP(due)}` : ''}</p>
          </div>
        </div>
        {isActive && <OrderProgress status={o.status} />}
        {delivery && <p className="mt-2 text-xs font-medium">{deliveryLabel(delivery.status)}{['PROGRAMADA', 'EN_RUTA'].includes(delivery.status) ? `: ${formatDate(delivery.scheduledFor)}` : ''}</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          <DetailDialog title={`Pedido ${o.number}`} endpoint={`/api/portal/pedidos/${o.id}`} />
          {!isActive && o._count.items > 0 && (
            <ActionDialog label="Repetir compra" title={`Repetir ${o.number}`} description="Un asesor le cotizará los mismos productos con el precio y las existencias de hoy." endpoint="/api/portal/solicitudes" fixed={{ kind: 'REPETIR', origen: 'PEDIDO', id: o.id }} icon="send" variant="outline" size="sm" submitLabel="Enviar solicitud"
              fields={[{ name: 'description', label: 'Cambios (opcional)', type: 'textarea', placeholder: 'Ej.: esta vez necesito 4 unidades' }]} />
          )}
        </div>
      </li>
    )
  }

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
          { label: 'Cotizaciones por responder', value: String(toAnswer), icon: FileText, tone: 'text-electric' },
          { label: 'Pedidos en curso', value: String(inProgress), icon: ShoppingBag, tone: 'text-turquoise' },
          { label: credit.overdueAmount > 0 ? `Saldo pendiente · vencido ${formatCOP(credit.overdueAmount)}` : 'Saldo pendiente', value: formatCOP(credit.balance), icon: Wallet, tone: 'text-orange' },
        ].map((k) => (
          <div key={k.label} className="surface-card p-5">
            <k.icon className={`h-5 w-5 ${k.tone}`} />
            <p className="mt-3 text-2xl font-bold">{k.value}</p>
            <p className="text-sm text-muted-foreground">{k.label}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="surface-card p-5">
          <h2 className="mb-3 flex items-center gap-2 font-semibold"><FileText className="h-4 w-4 text-electric" /> Mis cotizaciones</h2>
          <ul className="space-y-2">
            {quotes.slice(0, VISIBLE).map(quoteItem)}
            {quotes.length === 0 && <li className="text-sm text-muted-foreground">Aún no tiene cotizaciones.</li>}
          </ul>
          {quotes.length > VISIBLE && (
            <details className="mt-2">
              <summary className="cursor-pointer py-1 text-sm font-medium text-electric">Ver anteriores ({quotes.length - VISIBLE})</summary>
              <ul className="mt-2 space-y-2">{quotes.slice(VISIBLE).map(quoteItem)}</ul>
            </details>
          )}
        </section>
        <section className="surface-card p-5">
          <h2 className="mb-3 flex items-center gap-2 font-semibold"><ShoppingBag className="h-4 w-4 text-turquoise" /> Mis pedidos</h2>
          <ul className="space-y-2">
            {orders.slice(0, VISIBLE).map(orderItem)}
            {orders.length === 0 && <li className="text-sm text-muted-foreground">Aún no tiene pedidos.</li>}
          </ul>
          {orders.length > VISIBLE && (
            <details className="mt-2">
              <summary className="cursor-pointer py-1 text-sm font-medium text-electric">Ver anteriores ({orders.length - VISIBLE})</summary>
              <ul className="mt-2 space-y-2">{orders.slice(VISIBLE).map(orderItem)}</ul>
            </details>
          )}
        </section>
      </div>

      <section className="surface-card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-semibold"><UserRound className="h-4 w-4 text-electric" /> Mis datos</h2>
          <ActionDialog label="Actualizar" title="Actualizar mis datos" description="Para cambiar el nombre, el documento o el correo, radique una petición." endpoint="/api/portal/datos" method="PATCH" sendEmpty icon="clipboard" variant="outline" size="sm" submitLabel="Guardar cambios"
            fields={[
              { name: 'contactName', label: 'Persona de contacto', defaultValue: customer.contactName ?? undefined },
              { name: 'phone', label: 'Teléfono', type: 'tel', defaultValue: customer.phone ?? undefined },
              { name: 'city', label: 'Ciudad', defaultValue: customer.city ?? undefined },
              { name: 'zone', label: 'Barrio o zona', defaultValue: customer.zone ?? undefined },
              { name: 'address', label: 'Dirección', full: true, defaultValue: customer.address ?? undefined },
              { name: 'preferredChannel', label: 'Cómo prefiere que lo contactemos', type: 'select', full: true, defaultValue: customer.preferredChannel ?? undefined, options: opts(CUSTOMER_CHANNELS) },
            ]} />
        </div>
        <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          <div><dt className="text-muted-foreground">Código</dt><dd className="font-medium">{customer.code}</dd></div>
          <div><dt className="text-muted-foreground">Tipo</dt><dd className="font-medium">{customer.type === 'TALLER' ? 'Taller' : 'Particular'}</dd></div>
          <div><dt className="flex items-center gap-1 text-muted-foreground"><Phone className="h-3.5 w-3.5" /> Teléfono</dt><dd className="font-medium"><span suppressHydrationWarning>{customer.phone ?? 'No registrado'}</span></dd></div>
          <div><dt className="flex items-center gap-1 text-muted-foreground"><Mail className="h-3.5 w-3.5" /> Correo</dt><dd className="font-medium"><span suppressHydrationWarning>{customer.email ?? 'No registrado'}</span></dd></div>
          <div><dt className="flex items-center gap-1 text-muted-foreground"><MapPin className="h-3.5 w-3.5" /> Ubicación</dt><dd className="font-medium">{[customer.address, customer.zone, customer.city].filter(Boolean).join(', ') || 'No registrada'}</dd></div>
          <div><dt className="flex items-center gap-1 text-muted-foreground"><CalendarDays className="h-3.5 w-3.5" /> Cliente desde</dt><dd className="font-medium">{formatDate(customer.registeredAt)}</dd></div>
        </dl>
      </section>

      <section className="surface-card p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-semibold"><Car className="h-4 w-4 text-electric" /> Mis vehículos</h2>
          <ActionDialog label="Agregar" title="Agregar vehículo" description="Con estos datos el asesor confirma la compatibilidad de los repuestos." endpoint="/api/portal/vehiculos" variant="outline" size="sm" submitLabel="Agregar vehículo"
            fields={[{ name: 'make', label: 'Marca', required: true }, { name: 'model', label: 'Línea o modelo', required: true }, { name: 'year', label: 'Año', type: 'number' }, { name: 'plate', label: 'Placa' }, { name: 'engine', label: 'Motor' }]} />
        </div>
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {customer.vehicles.map((v) => (
            <li key={v.id} className="rounded-lg bg-muted/50 px-3 py-2 text-sm"><p className="font-medium">{[v.make, v.model, v.year].filter(Boolean).join(' ')}</p><p className="text-xs text-muted-foreground">{v.plate ? `Placa ${v.plate}` : 'Placa no registrada'}</p></li>
          ))}
          {customer.vehicles.length === 0 && <li className="text-sm text-muted-foreground">Aún no ha registrado vehículos.</li>}
        </ul>
      </section>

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
