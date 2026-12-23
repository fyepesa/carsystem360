import Link from 'next/link'
import type { CurrentUser } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { formatDate } from '@/lib/format'
import { colombiaDayRange, colombiaToday } from '@/lib/logistics'
import { can } from '@/lib/rbac'
import { canManageTask, followUpUsers, taskScope } from '@/lib/seguimiento'
import { TaskActions } from '@/components/admin/clientes/tarea-acciones'
import { DataTable, LoadError, Pill, type PillTone } from '@/components/admin/module-ui'

const PRIORITY: Record<string, { label: string; tone: PillTone }> = { ALTA: { label: 'Alta', tone: 'red' }, MEDIA: { label: 'Media', tone: 'electric' }, BAJA: { label: 'Baja', tone: 'muted' } }

/** CRM → Agenda de seguimiento: lo pendiente por fecha y lo ya cerrado con su resultado. */
export async function AgendaTab({ user, closed }: { user: CurrentUser; closed: boolean }) {
  const canAssign = can(user, 'tasks.assign')
  const seeAll = canAssign || can(user, 'crm.view_all')
  const today = colombiaDayRange(colombiaToday())
  async function load() {
    return Promise.all([
      prisma.followUpTask.findMany({
        where: { AND: [taskScope(user), { status: closed ? { not: 'PENDIENTE' } : 'PENDIENTE' }] },
        orderBy: closed ? { completedAt: 'desc' } : [{ dueDate: 'asc' }, { createdAt: 'asc' }],
        take: 200,
        select: {
          id: true, title: true, description: true, dueDate: true, status: true, priority: true, completedAt: true, assignedToId: true,
          assignedTo: { select: { name: true } }, customer: { select: { id: true, code: true, name: true, phone: true } }, quotation: { select: { number: true } },
        },
      }),
      canAssign && !closed ? followUpUsers() : Promise.resolve([]),
    ])
  }
  let data: Awaited<ReturnType<typeof load>>
  try {
    data = await load()
  } catch (e) {
    console.error('No se pudo cargar la agenda de seguimiento', e)
    return <LoadError what="la agenda de seguimiento" />
  }
  const [tasks, users] = data
  const options = canAssign ? users.map((u) => ({ value: u.id, label: u.name })) : undefined

  return (
    <div className="space-y-4">
      <nav aria-label="Estado de los seguimientos" className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground">Mostrar:</span>
        {[{ label: 'Pendientes', on: !closed, href: '/admin/clientes?vista=agenda' }, { label: 'Cerrados', on: closed, href: '/admin/clientes?vista=agenda&estado=cerrados' }].map((c) => (
          <Link key={c.label} href={c.href} aria-current={c.on ? 'true' : undefined} className={`rounded-full border px-3 py-1 text-xs font-medium transition ${c.on ? 'border-transparent bg-navy text-white dark:bg-electric' : 'bg-background hover:bg-muted'}`}>{c.label}</Link>
        ))}
      </nav>
      <DataTable
        title={`${closed ? 'Seguimientos cerrados' : 'Seguimientos pendientes'} (${tasks.length})`}
        subtitle={seeAll ? 'De todo el equipo.' : 'A su cargo.'}
        columns={[closed ? 'Cerrado' : 'Fecha', 'Seguimiento', 'Cliente', 'Responsable', 'Prioridad', closed ? 'Estado' : 'Acciones']}
        empty={closed ? 'Aún no hay seguimientos cerrados.' : 'No hay seguimientos pendientes. Programe uno desde aquí, desde la ficha del cliente o desde una cotización.'}
        minWidth={940}
        rows={tasks.map((t) => ({
          key: t.id,
          cells: [
            <div key="d" className="space-y-1 whitespace-nowrap text-xs"><p>{formatDate(closed ? t.completedAt : t.dueDate)}</p>{!closed && t.dueDate < today.from && <Pill tone="red">Atrasado</Pill>}{!closed && t.dueDate >= today.from && t.dueDate < today.to && <Pill tone="orange">Hoy</Pill>}</div>,
            <div key="t"><p className="font-medium">{t.title}</p>{t.description && <p className="whitespace-pre-line text-xs text-muted-foreground">{t.description}</p>}</div>,
            <div key="c" className="text-xs">{t.customer ? <Link href={`/admin/clientes/${t.customer.id}`} className="font-medium text-electric hover:underline">{t.customer.code} · {t.customer.name}</Link> : 'Mostrador'}<p className="text-muted-foreground" suppressHydrationWarning>{[t.customer?.phone, t.quotation?.number].filter(Boolean).join(' · ')}</p></div>,
            <span key="r" className="text-xs">{t.assignedTo?.name ?? 'Sin asignar'}</span>,
            <Pill key="p" tone={PRIORITY[t.priority].tone}>{PRIORITY[t.priority].label}</Pill>,
            closed ? <Pill key="a" tone={t.status === 'COMPLETADA' ? 'turquoise' : 'muted'}>{t.status === 'COMPLETADA' ? 'Hecho' : 'No aplica'}</Pill>
              : can(user, 'crm.edit') && canManageTask(user, t) ? <TaskActions key="a" task={t} users={options} /> : <span key="a" className="text-xs text-muted-foreground">Solo consulta</span>,
          ],
        }))}
      />
    </div>
  )
}
