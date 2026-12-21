import type { Metadata } from 'next'
import Link from 'next/link'
import type { Prisma } from '@prisma/client'
import { requireStaff } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { hasPermission, can } from '@/lib/rbac'
import { formatDate } from '@/lib/format'
import { PQR_CHANNELS, PQR_TYPES, PRIORITIES, opts } from '@/lib/catalogs'
import { customerOptions, isAdvisorScoped } from '@/lib/scope'
import { ActionDialog, type ActionField } from '@/components/admin/action-dialog'
import { DataTable, LoadError, ModuleHeader, Pill, RoleActions, type PillTone } from '@/components/admin/module-ui'
import { HabeasTab } from '@/components/admin/pqr/habeas-tab'
import { ABIERTAS } from '@/lib/privacidad-rules'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'PQR y Garantías' }

const PRIORITY: Record<string, { label: string; tone: PillTone }> = {
  ALTA: { label: 'Alta', tone: 'red' },
  MEDIA: { label: 'Media', tone: 'orange' },
  BAJA: { label: 'Baja', tone: 'muted' },
}

const TABS = [
  { id: 'pqr', label: 'PQR y garantías' },
  { id: 'habeas', label: 'Datos personales (habeas data)' },
] as const

export default async function PqrPage({ searchParams }: { searchParams: Promise<{ vista?: string }> }) {
  const user = await requireStaff('pqr.view', '/admin/pqr')
  const { vista } = await searchParams
  const tab = vista === 'habeas' ? 'habeas' : 'pqr'
  // Solicitudes de titulares abiertas: se muestran en la pestaña aunque se esté en la otra vista.
  // Se lanza ya y se espera después, en paralelo con la lista.
  const habeasAbiertasP = prisma.habeasRequest.count({ where: { status: { in: ABIERTAS } } }).catch(() => null)
  const canManage = can(user, 'pqr.manage')
  const scoped = isAdvisorScoped(user)
  const code = user.employeeCode ?? '__sin_codigo__'
  const where: Prisma.CustomerRequestWhereInput = scoped ? { OR: [{ responsibleCode: code }, { responsibleCode: null }] } : {}

  let rows: Awaited<ReturnType<typeof load>> = []
  let customers: { value: string; label: string }[] = []
  let employees: { value: string; label: string }[] = []
  let failed = false
  async function load() {
    return prisma.customerRequest.findMany({
      where,
      orderBy: [{ status: 'asc' }, { date: 'desc' }],
      take: 100,
      select: {
        id: true, code: true, date: true, type: true, channel: true, priority: true, status: true, description: true, resolution: true,
        dueDate: true, closedAt: true, resolutionDays: true,
        customer: { select: { code: true, name: true } }, responsible: { select: { label: true } },
      },
    })
  }
  if (tab === 'pqr') try {
    ;[rows, customers, employees] = await Promise.all([
      load(),
      canManage ? customerOptions(user) : Promise.resolve([]),
      canManage && !scoped
        ? prisma.employee.findMany({ orderBy: { code: 'asc' }, select: { code: true, label: true } }).then((l) => l.map((e) => ({ value: e.code, label: e.label })))
        : Promise.resolve([]),
    ])
  } catch (e) {
    console.error('No se pudieron cargar las PQR', e)
    failed = true
  }

  const fields: ActionField[] = [
    { name: 'customerId', label: 'Cliente', type: 'select', required: true, options: customers, full: true },
    { name: 'type', label: 'Tipo', type: 'select', required: true, options: opts(PQR_TYPES) },
    { name: 'channel', label: 'Canal de recepción', type: 'select', required: true, options: opts(PQR_CHANNELS) },
    { name: 'priority', label: 'Prioridad', type: 'select', required: true, options: [...PRIORITIES], defaultValue: 'MEDIA' },
    ...(!scoped ? [{ name: 'responsibleCode', label: 'Responsable', type: 'select' as const, options: employees, placeholder: 'Sin asignar' }] : []),
    { name: 'description', label: 'Descripción', type: 'textarea', required: true },
  ]
  const now = Date.now()
  const open = rows.filter((r) => r.status === 'ABIERTA').length

  const habeasAbiertas = await habeasAbiertasP
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <ModuleHeader
        icon="AlertCircle"
        title="PQR y Garantías"
        description={scoped ? 'PQR a su cargo y las que aún no tienen responsable.' : 'Peticiones, quejas, reclamos y garantías. Fecha límite: 15 días desde la radicación.'}
        actions={
          tab === 'pqr' && canManage && customers.length > 0 ? (
            <ActionDialog
              label="Radicar PQR"
              title="Radicar PQR"
              description={scoped ? 'Usted quedará como responsable. La fecha límite se calcula a 15 días.' : 'La fecha límite se calcula a 15 días.'}
              endpoint="/api/pqr"
              icon="clipboard"
              fields={fields}
              submitLabel="Radicar"
            />
          ) : undefined
        }
      />
      <nav aria-label="Vistas de PQR" className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={t.id === 'pqr' ? '/admin/pqr' : `/admin/pqr?vista=${t.id}`}
            aria-current={tab === t.id ? 'page' : undefined}
            className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm font-medium transition ${tab === t.id ? 'border-transparent bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}
          >
            {t.label}
            {t.id === 'habeas' && habeasAbiertas ? (
              <span className={`rounded-full px-2 text-xs font-semibold ${tab === t.id ? 'bg-primary-foreground/20' : 'bg-orange-100 text-orange-700 dark:bg-orange-950 dark:text-orange-300'}`}>{habeasAbiertas}</span>
            ) : null}
          </Link>
        ))}
      </nav>
      <RoleActions
        items={[
          { label: tab === 'pqr' ? 'Consultar PQR' : 'Consultar solicitudes de titulares', allowed: true },
          { label: tab === 'pqr' ? 'Radicar y cerrar PQR' : 'Radicar, verificar, prorrogar y responder solicitudes de titulares', allowed: canManage },
        ]}
      />
      {tab === 'habeas' ? (
        <HabeasTab
          canManage={canManage}
          customers={canManage ? await prisma.customer.findMany({ where: { deletedAt: null }, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true } }).then((l) => l.map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` }))).catch(() => []) : []}
        />
      ) : failed ? (
        <LoadError what="las PQR" />
      ) : (
        <DataTable
          title={`PQR (${rows.length})`}
          subtitle={`${open} abierta(s).`}
          columns={['Código', 'Cliente', 'Tipo / canal', 'Prioridad', 'Responsable', 'Estado', 'Descripción / resolución', 'Acción']}
          minWidth={1080}
          empty="No hay PQR para mostrar."
          rows={rows.map((r) => {
            const overdue = r.status === 'ABIERTA' && r.dueDate && r.dueDate.getTime() < now
            const pr = PRIORITY[r.priority] ?? PRIORITY.MEDIA
            return {
              key: r.id,
              cells: [
                <div key="c"><p className="font-mono text-xs font-semibold">{r.code}</p><p className="text-xs text-muted-foreground">{formatDate(r.date)}</p></div>,
                <span key="cl" className="text-xs">{r.customer ? `${r.customer.code} · ${r.customer.name}` : 'Cliente no registrado'}</span>,
                <div key="t" className="text-xs"><p className="font-medium">{r.type}</p><p className="text-muted-foreground">{r.channel}</p></div>,
                <Pill key="p" tone={pr.tone}>{pr.label}</Pill>,
                <span key="r" className="text-xs">{r.responsible?.label ?? 'Sin asignar'}</span>,
                <div key="s" className="space-y-1">
                  <Pill tone={r.status === 'ABIERTA' ? (overdue ? 'red' : 'orange') : 'turquoise'}>{r.status === 'ABIERTA' ? (overdue ? 'Abierta · vencida' : 'Abierta') : 'Cerrada'}</Pill>
                  <p className="text-xs text-muted-foreground">{r.status === 'ABIERTA' ? `Límite ${formatDate(r.dueDate)}` : `${r.resolutionDays ?? '—'} día(s)`}</p>
                </div>,
                <div key="d" className="max-w-xs text-xs"><p className="line-clamp-2">{r.description}</p>{r.resolution && <p className="mt-1 text-muted-foreground">→ {r.resolution}</p>}</div>,
                canManage && r.status === 'ABIERTA' ? (
                  <ActionDialog
                    key="ac"
                    label="Cerrar"
                    title={`Cerrar ${r.code}`}
                    description="Se registra la fecha de cierre y los días de resolución."
                    endpoint={`/api/pqr/${r.id}`}
                    method="PATCH"
                    icon="check"
                    variant="outline"
                    size="sm"
                    fields={[{ name: 'resolution', label: 'Resolución', type: 'textarea', required: true }]}
                    submitLabel="Cerrar PQR"
                  />
                ) : (
                  <span key="ac" className="text-xs text-muted-foreground">—</span>
                ),
              ],
            }
          })}
        />
      )}
    </div>
  )
}
