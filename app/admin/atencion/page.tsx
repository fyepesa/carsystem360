import type { Metadata } from 'next'
import Link from 'next/link'
import type { Prisma } from '@prisma/client'
import { requireStaff } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { hasPermission, can } from '@/lib/rbac'
import { formatDateTime } from '@/lib/format'
import { CONTACT_ORIGINS, INTERACTION_CHANNELS, INTERACTION_REASONS, INTERACTION_STATUS, opts } from '@/lib/catalogs'
import { customerOptions, isAdvisorScoped } from '@/lib/scope'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, ModuleHeader, Pill, RoleActions } from '@/components/admin/module-ui'
import { InboxTab, inboxWhere } from '@/components/admin/atencion/inbox-tab'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Atención y Comunicaciones' }

const TABS = [
  { id: 'interacciones', label: 'Interacciones' },
  { id: 'bandeja', label: 'Bandeja del asesor' },
] as const
type TabId = (typeof TABS)[number]['id']

export default async function AtencionPage({ searchParams }: { searchParams: Promise<{ vista?: string }> }) {
  const user = await requireStaff('comms.view', '/admin/atencion')
  const canManage = can(user, 'comms.manage')
  const { vista } = await searchParams
  const tab: TabId = vista === 'bandeja' ? 'bandeja' : 'interacciones'
  // Número de solicitudes pendientes en la bandeja, visible en la pestaña aunque se esté en la otra vista.
  // Se lanza ya y se espera después, en paralelo con la lista.
  const pendientesP = prisma.interaction.count({ where: inboxWhere(user) }).catch(() => null)
  const scoped = isAdvisorScoped(user)
  const code = user.employeeCode ?? '__sin_codigo__'
  const where: Prisma.InteractionWhereInput = scoped ? { OR: [{ advisorCode: code }, { advisorCode: null, status: 'ABIERTA' }] } : {}

  let rows: Awaited<ReturnType<typeof load>> = []
  let customers: { value: string; label: string }[] = []
  let openCount = 0
  let failed = false
  async function load() {
    return prisma.interaction.findMany({
      where,
      orderBy: [{ occurredAt: 'desc' }, { code: 'desc' }],
      take: 60,
      select: {
        id: true, code: true, occurredAt: true, channel: true, reason: true, status: true, result: true, notes: true, advisorCode: true,
        customer: { select: { code: true, name: true } }, advisor: { select: { label: true } },
      },
    })
  }
  if (tab === 'interacciones') try {
    ;[rows, customers, openCount] = await Promise.all([
      load(),
      canManage ? customerOptions(user) : Promise.resolve([]),
      prisma.interaction.count({ where: { AND: [where, { status: 'ABIERTA' }] } }),
    ])
  } catch (e) {
    console.error('No se pudieron cargar las interacciones', e)
    failed = true
  }

  const pendientes = await pendientesP
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <ModuleHeader
        icon="MessageSquare"
        title="Atención y Comunicaciones"
        description={scoped ? 'Sus interacciones, las solicitudes abiertas sin asesor asignado y su bandeja de solicitudes sin existencias.' : 'Interacciones con clientes por todos los canales y bandeja del asesor para las solicitudes sin existencias.'}
        actions={
          canManage && tab === 'interacciones' ? (
            <ActionDialog
              label="Registrar interacción"
              title="Registrar interacción"
              description="Si el contacto no es un cliente registrado, deje el cliente vacío: quedará como contacto no identificado."
              endpoint="/api/atencion/interacciones"
              icon="send"
              fields={[
                { name: 'channel', label: 'Canal', type: 'select', required: true, options: opts(INTERACTION_CHANNELS) },
                { name: 'reason', label: 'Motivo', type: 'select', required: true, options: opts(INTERACTION_REASONS) },
                { name: 'customerId', label: 'Cliente', type: 'select', options: customers, placeholder: 'Contacto no identificado', full: true },
                { name: 'contactOrigin', label: 'Origen del contacto', type: 'select', options: opts(CONTACT_ORIGINS) },
                { name: 'status', label: 'Estado', type: 'select', required: true, options: [...INTERACTION_STATUS], defaultValue: 'CERRADA' },
                { name: 'result', label: 'Resultado', placeholder: 'Ej.: Se envió precio', full: true },
                { name: 'notes', label: 'Detalle', type: 'textarea', required: true },
              ]}
              submitLabel="Registrar"
            />
          ) : undefined
        }
      />
      <nav aria-label="Vistas de Atención" className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={t.id === 'interacciones' ? '/admin/atencion' : `/admin/atencion?vista=${t.id}`}
            aria-current={tab === t.id ? 'page' : undefined}
            className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm font-medium transition ${tab === t.id ? 'border-transparent bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}
          >
            {t.label}
            {t.id === 'bandeja' && pendientes ? (
              <span className={`rounded-full px-2 text-xs font-semibold ${tab === t.id ? 'bg-primary-foreground/20' : 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300'}`}>{pendientes}</span>
            ) : null}
          </Link>
        ))}
      </nav>
      <RoleActions
        items={
          tab === 'bandeja'
            ? [
                { label: 'Ver solicitudes abiertas', allowed: true },
                { label: 'Analizar con IA, editar y enviar respuestas', allowed: canManage },
              ]
            : [
                { label: 'Consultar interacciones', allowed: true },
                { label: 'Registrar y cerrar interacciones', allowed: canManage },
              ]
        }
      />
      {tab === 'bandeja' ? (
        <InboxTab user={user} canManage={canManage} />
      ) : failed ? (
        <LoadError what="las interacciones" />
      ) : (
        <DataTable
          title={`Últimas interacciones (${rows.length})`}
          subtitle={`${openCount} abierta(s) que requieren seguimiento.`}
          columns={['Código', 'Fecha', 'Cliente', 'Canal / motivo', 'Asesor', 'Estado', 'Resultado / detalle', 'Acción']}
          minWidth={1040}
          empty="No hay interacciones para mostrar."
          rows={rows.map((r) => ({
            key: r.id,
            cells: [
              <span key="c" className="font-mono text-xs font-semibold">{r.code}</span>,
              <span key="f" className="whitespace-nowrap text-xs">{formatDateTime(r.occurredAt)}</span>,
              <span key="cl" className="text-xs">{r.customer ? `${r.customer.code} · ${r.customer.name}` : <span className="text-muted-foreground">Contacto no identificado</span>}</span>,
              <div key="m" className="text-xs"><p className="font-medium">{r.channel}</p><p className="text-muted-foreground">{r.reason}</p></div>,
              <span key="a" className="text-xs">{r.advisor?.label ?? 'Sin asignar'}</span>,
              <Pill key="s" tone={r.status === 'ABIERTA' ? 'orange' : 'muted'}>{r.status === 'ABIERTA' ? 'Abierta' : 'Cerrada'}</Pill>,
              <div key="r" className="max-w-xs text-xs"><p>{r.result ?? '—'}</p>{r.notes && <p className="line-clamp-2 text-muted-foreground">{r.notes}</p>}</div>,
              canManage && r.status === 'ABIERTA' ? (
                <ActionDialog
                  key="ac"
                  label="Cerrar"
                  title={`Cerrar interacción ${r.code}`}
                  endpoint={`/api/atencion/interacciones/${r.id}`}
                  method="PATCH"
                  icon="check"
                  variant="outline"
                  size="sm"
                  fields={[{ name: 'result', label: 'Resultado de la atención', required: true, full: true, placeholder: 'Ej.: Cotización enviada por WhatsApp' }]}
                  submitLabel="Cerrar interacción"
                />
              ) : (
                <span key="ac" className="text-xs text-muted-foreground">—</span>
              ),
            ],
          }))}
        />
      )}
    </div>
  )
}
