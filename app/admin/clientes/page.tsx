import type { Metadata } from 'next'
import Link from 'next/link'
import { requireStaff } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { can } from '@/lib/rbac'
import { crmScope, customerOptions } from '@/lib/scope'
import { followUpUsers } from '@/lib/seguimiento'
import { formatDate } from '@/lib/format'
import { ActionDialog, type ActionField } from '@/components/admin/action-dialog'
import { DataTable, LoadError, ModuleHeader, Pill, RoleActions } from '@/components/admin/module-ui'
import { CONSENT, CUSTOMER_CHANNELS, PAYMENT_TERMS, opts } from '@/lib/catalogs'
import { AutorizacionesTab } from '@/components/admin/clientes/autorizaciones-tab'
import { AgendaTab } from '@/components/admin/clientes/agenda-tab'
import { followUpFields } from '@/components/admin/clientes/campos'
import { ABIERTAS } from '@/lib/privacidad-rules'

// Reclamos de la Ley 1581 (todo lo que no es consulta): mientras estén abiertos el cliente lleva la leyenda «reclamo en trámite».
const RECLAMOS = ['ACTUALIZACION', 'RECTIFICACION', 'SUPRESION', 'REVOCATORIA', 'INFRACCION']

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'CRM y Clientes' }

const FIELDS: ActionField[] = [
  { name: 'name', label: 'Nombre o razón social', required: true, full: true, placeholder: 'Ej.: Taller El Pistón' },
  { name: 'type', label: 'Tipo de cliente', type: 'select', required: true, options: [{ value: 'TALLER', label: 'Taller (B2B)' }, { value: 'PARTICULAR', label: 'Particular (B2C)' }] },
  { name: 'contactName', label: 'Persona de contacto' },
  { name: 'phone', label: 'Teléfono', type: 'tel', placeholder: '+57 300 000 0000' },
  { name: 'email', label: 'Correo', type: 'email' },
  { name: 'city', label: 'Ciudad', defaultValue: 'Medellín' },
  { name: 'zone', label: 'Barrio o zona' },
  { name: 'preferredChannel', label: 'Canal preferido', type: 'select', options: opts(CUSTOMER_CHANNELS) },
  { name: 'paymentTerms', label: 'Condición de pago', type: 'select', options: opts(PAYMENT_TERMS) },
  { name: 'dataConsent', label: 'Autorización de datos', type: 'select', options: opts(CONSENT), placeholder: 'No registrado' },
  { name: 'specialty', label: 'Especialidad (talleres)', placeholder: 'Ej.: Frenos y suspensión', full: true },
]

export default async function ClientesPage({ searchParams }: { searchParams: Promise<{ vista?: string; q?: string; estado?: string }> }) {
  const user = await requireStaff('crm.view', '/admin/clientes')
  const canCreate = can(user, 'crm.create')
  const seeAll = can(user, 'crm.view_all')
  const { vista, q, estado } = await searchParams
  // El registro de autorizaciones abarca a todos los clientes: solo para quien ve todos.
  const tab = vista === 'agenda' ? 'agenda' : vista === 'autorizaciones' && seeAll ? 'autorizaciones' : 'clientes'
  const canEdit = can(user, 'crm.edit')
  const canAssign = can(user, 'tasks.assign')
  // Opciones para programar un seguimiento desde la agenda.
  const [taskCustomers, taskUsers] = tab === 'agenda' && canEdit
    ? await Promise.all([customerOptions(user), canAssign ? followUpUsers() : []]).catch(() => [[], []] as [{ value: string; label: string }[], { id: string; name: string }[]])
    : [[], []]

  let customers: Awaited<ReturnType<typeof load>> = []
  let failed = false
  async function load() {
    return prisma.customer.findMany({
      where: crmScope(user),
      orderBy: { code: 'asc' },
      take: 300,
      select: {
        id: true, code: true, name: true, type: true, contactName: true, phone: true, email: true, city: true, zone: true,
        preferredChannel: true, paymentTerms: true, registeredAt: true, sourceFile: true,
        _count: { select: { quotations: true, orders: true } },
      },
    })
  }
  // Clientes con reclamo de datos abierto (consulta aparte: si la tabla aún no existe, la lista sigue funcionando).
  let enTramite = new Set<string>()
  if (tab === 'clientes') try {
    customers = await load()
  } catch (e) {
    console.error('No se pudo cargar el CRM', e)
    failed = true
  }
  if (tab === 'clientes' && customers.length) {
    enTramite = await prisma.habeasRequest
      .findMany({ where: { status: { in: ABIERTAS }, type: { in: RECLAMOS }, customerId: { in: customers.map((c) => c.id) } }, select: { customerId: true } })
      .then((l) => new Set(l.map((x) => x.customerId!).filter(Boolean)))
      .catch(() => new Set<string>())
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <ModuleHeader
        icon="Users"
        title="CRM y Clientes"
        description={seeAll ? 'Fichas de clientes talleres y particulares.' : 'Clientes que usted registró o con los que tiene cotizaciones o interacciones.'}
        actions={
          canCreate && tab === 'clientes' ? (
            <ActionDialog
              label="Registrar cliente"
              title="Registrar cliente"
              description="El código se asigna automáticamente. Se verifica que no exista otro cliente con el mismo nombre, correo o teléfono."
              endpoint="/api/crm/clientes"
              fields={FIELDS}
              submitLabel="Registrar cliente"
            />
          ) : canEdit && tab === 'agenda' ? (
            <ActionDialog
              label="Programar seguimiento"
              title="Programar seguimiento"
              endpoint="/api/crm/tareas"
              fields={followUpFields({ customers: taskCustomers, users: canAssign ? taskUsers.map((u) => ({ value: u.id, label: u.name })) : undefined })}
              submitLabel="Programar"
            />
          ) : undefined
        }
      />
      <nav aria-label="Vistas del CRM" className="flex flex-wrap gap-2">
        {[{ id: 'clientes', label: 'Clientes' }, { id: 'agenda', label: 'Agenda de seguimiento' }, ...(seeAll ? [{ id: 'autorizaciones', label: 'Autorizaciones de datos' }] : [])].map((t) => (
          <Link
            key={t.id}
            href={t.id === 'clientes' ? '/admin/clientes' : `/admin/clientes?vista=${t.id}`}
            aria-current={tab === t.id ? 'page' : undefined}
            className={`rounded-full border px-4 py-1.5 text-sm font-medium transition ${tab === t.id ? 'border-transparent bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      <RoleActions items={[{ label: 'Consultar clientes', allowed: true }, { label: 'Registrar clientes', allowed: canCreate }, { label: 'Editar clientes', allowed: canEdit }, { label: 'Asignar seguimientos', allowed: canAssign }]} />
      {tab === 'autorizaciones' ? (
        <AutorizacionesTab q={q} />
      ) : tab === 'agenda' ? (
        <AgendaTab user={user} closed={estado === 'cerrados'} />
      ) : failed ? (
        <LoadError what="los clientes" />
      ) : (
        <DataTable
          title={`Clientes (${customers.length})`}
          columns={['Código', 'Cliente', 'Tipo', 'Contacto', 'Ciudad / zona', 'Canal', 'Cotiz. / pedidos', 'Registro']}
          empty={seeAll ? 'No hay clientes registrados.' : 'Aún no tiene clientes asociados. Registre uno con el botón "Registrar cliente".'}
          minWidth={980}
          rows={customers.map((c) => ({
            key: c.id,
            cells: [
              <span key="c" className="font-mono text-xs font-semibold">{c.code}</span>,
              <div key="n"><Link href={`/admin/clientes/${c.id}`} className="font-medium text-electric hover:underline">{c.name}</Link><p className="text-xs text-muted-foreground">{c.contactName ?? 'Contacto no registrado'}</p>{enTramite.has(c.id) && <Link href="/admin/pqr?vista=habeas" title="Reclamo de datos personales abierto (Ley 1581, art. 15)"><Pill tone="orange">Reclamo en trámite</Pill></Link>}</div>,
              <Pill key="t" tone={c.type === 'TALLER' ? 'navy' : 'electric'}>{c.type === 'TALLER' ? 'Taller' : 'Particular'}</Pill>,
              <div key="p" className="text-xs"><p suppressHydrationWarning>{c.phone ?? 'Sin teléfono'}</p><p className="text-muted-foreground" suppressHydrationWarning>{c.email ?? 'Sin correo'}</p></div>,
              <span key="z" className="text-xs">{c.city ?? 'No registrada'} · {c.zone ?? 'No registrada'}</span>,
              <span key="ch" className="text-xs">{c.preferredChannel ?? '—'}</span>,
              <span key="q" className="text-xs">{c._count.quotations} / {c._count.orders}</span>,
              <div key="r" className="text-xs"><p>{formatDate(c.registeredAt, 'Fecha no registrada')}</p>{c.sourceFile === 'crm' && <Pill tone="turquoise">Nuevo en CRM</Pill>}</div>,
            ],
          }))}
        />
      )}
    </div>
  )
}
