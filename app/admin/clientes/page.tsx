import type { Metadata } from 'next'
import type { Prisma } from '@prisma/client'
import { requireStaff } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { hasPermission } from '@/lib/rbac'
import { formatDate } from '@/lib/format'
import { ActionDialog, type ActionField } from '@/components/admin/action-dialog'
import { DataTable, LoadError, ModuleHeader, Pill, RoleActions } from '@/components/admin/module-ui'
import { CONSENT, CUSTOMER_CHANNELS, PAYMENT_TERMS, opts } from '@/lib/catalogs'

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

export default async function ClientesPage() {
  const user = await requireStaff('crm.view', '/admin/clientes')
  const canCreate = hasPermission(user.role, 'crm.create')
  const seeAll = hasPermission(user.role, 'crm.view_all')
  const code = user.employeeCode ?? '__sin_codigo__'
  const where: Prisma.CustomerWhereInput = seeAll
    ? { deletedAt: null }
    : {
        deletedAt: null,
        OR: [{ createdById: user.id }, { quotations: { some: { advisorCode: code } } }, { interactions: { some: { advisorCode: code } } }],
      }

  let customers: Awaited<ReturnType<typeof load>> = []
  let failed = false
  async function load() {
    return prisma.customer.findMany({
      where,
      orderBy: { code: 'asc' },
      take: 300,
      select: {
        id: true, code: true, name: true, type: true, contactName: true, phone: true, email: true, city: true, zone: true,
        preferredChannel: true, paymentTerms: true, registeredAt: true, sourceFile: true,
        _count: { select: { quotations: true, orders: true } },
      },
    })
  }
  try {
    customers = await load()
  } catch (e) {
    console.error('No se pudo cargar el CRM', e)
    failed = true
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <ModuleHeader
        icon="Users"
        title="CRM y Clientes"
        description={seeAll ? 'Fichas de clientes talleres y particulares.' : 'Clientes que usted registró o con los que tiene cotizaciones o interacciones.'}
        actions={
          canCreate ? (
            <ActionDialog
              label="Registrar cliente"
              title="Registrar cliente"
              description="El código se asigna automáticamente. Se verifica que no exista otro cliente con el mismo nombre, correo o teléfono."
              endpoint="/api/crm/clientes"
              fields={FIELDS}
              submitLabel="Registrar cliente"
            />
          ) : undefined
        }
      />
      <RoleActions items={[{ label: 'Consultar clientes', allowed: true }, { label: 'Registrar clientes', allowed: canCreate }]} />
      {failed ? (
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
              <div key="n"><p className="font-medium">{c.name}</p><p className="text-xs text-muted-foreground">{c.contactName ?? 'Contacto no registrado'}</p></div>,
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
