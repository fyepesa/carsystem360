import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { requireStaff } from '@/lib/authz'
import { CUSTOMER_CHANNELS, opts } from '@/lib/catalogs'
import { openOrdersOf } from '@/lib/credito'
import { evaluateCredit } from '@/lib/credito-rules'
import { prisma } from '@/lib/db'
import { formatCOP, formatDate } from '@/lib/format'
import { ABIERTAS } from '@/lib/privacidad-rules'
import { can } from '@/lib/rbac'
import { crmScope, interactionScope, orderScope, quoteScope, requestScope } from '@/lib/scope'
import { canManageTask, followUpUsers, taskScope } from '@/lib/seguimiento'
import { ActionDialog, type ActionField } from '@/components/admin/action-dialog'
import { DetailDialog } from '@/components/admin/detail-dialog'
import { followUpFields } from '@/components/admin/clientes/campos'
import { TaskActions } from '@/components/admin/clientes/tarea-acciones'
import { DataTable, ModuleHeader, Pill } from '@/components/admin/module-ui'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Ficha del cliente' }

const LAST = 10
const LABEL: Record<string, string> = { EN_REVISION: 'En revisión', PENDIENTE_INFO: 'Pendiente de información', PREPARACION: 'En preparación', HISTORICO: 'Histórico' }
const human = (s: string) => LABEL[s] ?? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ')

function Card({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="surface-card min-w-0 p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-base font-semibold">{title}</h2>{action}</div>
      {children}
    </section>
  )
}
const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>

export default async function FichaClientePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const user = await requireStaff('crm.view', `/admin/clientes/${id}`)
  const [canEdit, canCreate, canAssign, seeQuotes, seeOrders, seeComms, seePqr] = (['crm.edit', 'crm.create', 'tasks.assign', 'quotes.view', 'orders.view', 'comms.view', 'pqr.view'] as const).map((p) => can(user, p))

  const c = await prisma.customer.findFirst({
    where: { AND: [{ id }, crmScope(user)] },
    include: {
      vehicles: { orderBy: { createdAt: 'desc' } },
      notes: { orderBy: { createdAt: 'desc' }, take: 20, include: { author: { select: { name: true } } } },
    },
  })
  if (!c) notFound()

  // Cada bloque respeta el alcance de quien consulta: el asesor ve sus cotizaciones y pedidos de este cliente, no los de otros.
  const [quotes, quoteCount, orders, orderCount, open, interactions, requests, tasks, claims, users] = await Promise.all([
    seeQuotes ? prisma.quotation.findMany({ where: { AND: [{ customerId: id }, quoteScope(user)] }, orderBy: { date: 'desc' }, take: LAST, select: { id: true, number: true, date: true, status: true, total: true } }) : [],
    seeQuotes ? prisma.quotation.count({ where: { AND: [{ customerId: id }, quoteScope(user)] } }) : 0,
    seeOrders ? prisma.order.findMany({ where: { AND: [{ customerId: id }, orderScope(user)] }, orderBy: { date: 'desc' }, take: LAST, select: { id: true, number: true, date: true, status: true, total: true, paidAmount: true, isHistorical: true } }) : [],
    seeOrders ? prisma.order.count({ where: { AND: [{ customerId: id }, orderScope(user)] } }) : 0,
    seeOrders ? openOrdersOf(prisma, id) : [],
    seeComms ? prisma.interaction.findMany({ where: { AND: [{ customerId: id }, interactionScope(user)] }, orderBy: { occurredAt: 'desc' }, take: LAST, select: { id: true, code: true, occurredAt: true, channel: true, reason: true, status: true } }) : [],
    seePqr ? prisma.customerRequest.findMany({ where: { AND: [{ customerId: id }, requestScope(user)] }, orderBy: { createdAt: 'desc' }, take: LAST, select: { id: true, code: true, type: true, status: true, dueDate: true } }) : [],
    prisma.followUpTask.findMany({ where: { AND: [{ customerId: id }, taskScope(user)] }, orderBy: [{ status: 'asc' }, { dueDate: 'asc' }], take: 20, select: { id: true, title: true, description: true, dueDate: true, status: true, assignedToId: true, assignedTo: { select: { name: true } } } }),
    prisma.habeasRequest.count({ where: { customerId: id, status: { in: ABIERTAS }, type: { not: 'CONSULTA' } } }).catch(() => 0),
    canAssign ? followUpUsers() : [],
  ])
  const credit = evaluateCredit({ creditLimit: c.creditLimit === null ? null : Number(c.creditLimit), creditDays: c.creditDays, paymentTerms: c.paymentTerms, openOrders: open, newAmount: 0 })
  const userOpts = canAssign ? users.map((u) => ({ value: u.id, label: u.name })) : undefined

  const v = (x: string | null) => x ?? undefined
  const editFields: ActionField[] = [
    { name: 'name', label: 'Nombre o razón social', required: true, full: true, defaultValue: c.name },
    { name: 'type', label: 'Tipo de cliente', type: 'select', required: true, defaultValue: c.type, options: [{ value: 'TALLER', label: 'Taller (B2B)' }, { value: 'PARTICULAR', label: 'Particular (B2C)' }] },
    { name: 'preferredChannel', label: 'Canal preferido', type: 'select', defaultValue: v(c.preferredChannel), options: opts(CUSTOMER_CHANNELS) },
    { name: 'contactName', label: 'Persona de contacto', defaultValue: v(c.contactName) },
    { name: 'contactRole', label: 'Cargo', defaultValue: v(c.contactRole) },
    { name: 'phone', label: 'Teléfono', type: 'tel', defaultValue: v(c.phone) },
    { name: 'email', label: 'Correo', type: 'email', defaultValue: v(c.email) },
    { name: 'documentType', label: 'Tipo de documento', defaultValue: v(c.documentType), placeholder: 'NIT, CC, CE' },
    { name: 'documentNumber', label: 'Número de documento', defaultValue: v(c.documentNumber) },
    { name: 'city', label: 'Ciudad', defaultValue: v(c.city) },
    { name: 'zone', label: 'Barrio o zona', defaultValue: v(c.zone) },
    { name: 'address', label: 'Dirección', full: true, defaultValue: v(c.address) },
    { name: 'specialty', label: 'Especialidad (talleres)', full: true, defaultValue: v(c.specialty) },
  ]
  const facts: [string, string][] = [
    ['Contacto', [c.contactName, c.contactRole].filter(Boolean).join(' · ') || 'No registrado'], ['Teléfono', c.phone ?? 'No registrado'], ['Correo', c.email ?? 'No registrado'],
    ['Documento', [c.documentType, c.documentNumber].filter(Boolean).join(' ') || 'No registrado'], ['Ubicación', [c.address, c.zone, c.city].filter(Boolean).join(', ') || 'No registrada'],
    ['Canal preferido', c.preferredChannel ?? 'No registrado'], ['Condición de pago', c.paymentTerms ?? 'No registrada'], ['Autorización de datos', c.dataConsent],
    ['Cliente desde', formatDate(c.registeredAt ?? c.createdAt)], ...(c.specialty ? [['Especialidad', c.specialty] as [string, string]] : []),
  ]

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <Link href="/admin/clientes" className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Clientes</Link>
      <ModuleHeader
        icon="Users"
        title={c.name}
        description={`${c.code} · ${c.type === 'TALLER' ? 'Taller' : 'Particular'}`}
        actions={
          <>
            {canEdit && <ActionDialog label="Programar seguimiento" title={`Seguimiento a ${c.name}`} endpoint="/api/crm/tareas" fixed={{ customerId: c.id }} fields={followUpFields({ users: userOpts })} submitLabel="Programar" />}
            {canEdit && <ActionDialog label="Editar datos" title={`Editar ${c.code}`} description="Un campo vacío borra el dato. El crédito y las autorizaciones de datos se cambian en su propia sección." endpoint={`/api/crm/clientes/${c.id}`} method="PATCH" sendEmpty icon="clipboard" variant="outline" fields={editFields} submitLabel="Guardar cambios" />}
          </>
        }
      />
      {(claims > 0 || !c.active) && (
        <div className="flex flex-wrap gap-2">
          {claims > 0 && <Pill tone="orange">Reclamo de datos personales en trámite</Pill>}
          {!c.active && <Pill tone="red">Cliente inactivo: no contactar con fines comerciales</Pill>}
        </div>
      )}

      <Card title="Datos">
        <dl className="grid gap-x-4 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {facts.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="break-words font-medium" suppressHydrationWarning>{value}</dd></div>)}
          {seeOrders && <div><dt className="text-xs text-muted-foreground">Saldo por cobrar</dt><dd className="font-medium">{formatCOP(credit.balance)}{credit.overdueAmount > 0 && <span className="text-destructive"> · vencido {formatCOP(credit.overdueAmount)}</span>}</dd></div>}
          {seeOrders && credit.limit !== null && <div><dt className="text-xs text-muted-foreground">Cupo de crédito</dt><dd className="font-medium">{formatCOP(credit.limit)}</dd></div>}
        </dl>
      </Card>

      <Card title="Seguimientos">
        {tasks.length === 0 ? <Empty>Sin seguimientos programados.</Empty> : (
          <ul className="space-y-2">
            {tasks.map((t) => (
              <li key={t.id} className="flex flex-wrap items-start justify-between gap-3 rounded-lg bg-muted/50 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="font-medium">{t.title}</p>
                  <p className="text-xs text-muted-foreground">{t.status === 'PENDIENTE' ? `Para el ${formatDate(t.dueDate)}` : t.status === 'COMPLETADA' ? 'Hecho' : 'No aplica'} · {t.assignedTo?.name ?? 'Sin asignar'}</p>
                  {t.description && <p className="whitespace-pre-line text-xs text-muted-foreground">{t.description}</p>}
                </div>
                {t.status === 'PENDIENTE' && canEdit && canManageTask(user, t) && <TaskActions task={t} users={userOpts} />}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {seeQuotes && (
        <DataTable title={`Cotizaciones (${quoteCount})`} subtitle={quoteCount > LAST ? `Las ${LAST} más recientes.` : undefined} columns={['Número', 'Fecha', 'Estado', 'Total', 'Detalle']} minWidth={560} empty="Sin cotizaciones."
          rows={quotes.map((q) => ({ key: q.id, cells: [<span key="n" className="font-mono text-xs font-semibold">{q.number}</span>, formatDate(q.date), human(q.status), formatCOP(Number(q.total)), <DetailDialog key="v" title={`Cotización ${q.number}`} endpoint={`/api/cotizaciones/${q.id}`} />] }))} />
      )}
      {seeOrders && (
        <DataTable title={`Pedidos (${orderCount})`} subtitle={orderCount > LAST ? `Los ${LAST} más recientes.` : undefined} columns={['Número', 'Fecha', 'Estado', 'Total', 'Saldo', 'Detalle']} minWidth={620} empty="Sin pedidos."
          rows={orders.map((o) => ({ key: o.id, cells: [<span key="n" className="font-mono text-xs font-semibold">{o.number}</span>, formatDate(o.date), human(o.status), formatCOP(Number(o.total)), o.isHistorical || ['CANCELADO', 'DEVUELTO'].includes(o.status) ? '—' : formatCOP(Math.max(0, Number(o.total) - Number(o.paidAmount))), <DetailDialog key="v" title={`Pedido ${o.number}`} endpoint={`/api/pedidos/${o.id}`} />] }))} />
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title={`Vehículos (${c.vehicles.length})`} action={canCreate && (
          <ActionDialog label="Agregar" title="Agregar vehículo" endpoint={`/api/crm/clientes/${c.id}/vehiculos`} variant="outline" size="sm" submitLabel="Agregar vehículo"
            fields={[{ name: 'make', label: 'Marca', required: true }, { name: 'model', label: 'Modelo', required: true }, { name: 'year', label: 'Año', type: 'number' }, { name: 'plate', label: 'Placa' }, { name: 'engine', label: 'Motor' }, { name: 'notes', label: 'Observaciones', type: 'textarea' }]} />
        )}>
          {c.vehicles.length === 0 ? <Empty>Sin vehículos registrados.</Empty> : (
            <ul className="space-y-2">{c.vehicles.map((x) => <li key={x.id} className="rounded-lg bg-muted/50 px-3 py-2 text-sm"><p className="font-medium">{[x.make, x.model, x.year].filter(Boolean).join(' ')}</p><p className="text-xs text-muted-foreground">{[x.plate && `Placa ${x.plate}`, x.engine && `Motor ${x.engine}`, x.version, x.notes].filter(Boolean).join(' · ') || 'Sin más datos'}</p></li>)}</ul>
          )}
        </Card>
        <Card title="Notas internas" action={canCreate && (
          <ActionDialog label="Agregar" title="Agregar nota" endpoint={`/api/crm/clientes/${c.id}/notas`} variant="outline" size="sm" submitLabel="Agregar nota" fields={[{ name: 'content', label: 'Nota', type: 'textarea', required: true, hint: 'El cliente no la ve en su portal.' }]} />
        )}>
          {c.notes.length === 0 ? <Empty>Sin notas.</Empty> : (
            <ul className="space-y-2">{c.notes.map((n) => <li key={n.id} className="rounded-lg bg-muted/50 px-3 py-2 text-sm"><p className="whitespace-pre-line break-words">{n.content}</p><p className="text-xs text-muted-foreground">{n.author?.name ?? 'Sistema'} · {formatDate(n.createdAt)}</p></li>)}</ul>
          )}
        </Card>
        {seeComms && (
          <Card title="Interacciones recientes">
            {interactions.length === 0 ? <Empty>Sin interacciones.</Empty> : <ul className="space-y-2">{interactions.map((i) => <li key={i.id} className="rounded-lg bg-muted/50 px-3 py-2 text-sm"><p className="font-medium">{i.reason}</p><p className="text-xs text-muted-foreground">{i.code} · {i.channel} · {formatDate(i.occurredAt)} · {human(i.status)}</p></li>)}</ul>}
          </Card>
        )}
        {seePqr && (
          <Card title="PQR y garantías">
            {requests.length === 0 ? <Empty>Sin PQR.</Empty> : <ul className="space-y-2">{requests.map((r) => <li key={r.id} className="rounded-lg bg-muted/50 px-3 py-2 text-sm"><p className="font-medium">{r.code} · {r.type}</p><p className="text-xs text-muted-foreground">{human(r.status)}{r.status === 'ABIERTA' && r.dueDate ? ` · límite ${formatDate(r.dueDate)}` : ''}</p></li>)}</ul>}
          </Card>
        )}
      </div>
    </div>
  )
}
