import { prisma } from '@/lib/db'
import { POST_FORMATS, POST_NETWORKS, opts } from '@/lib/catalogs'
import { formatInt } from '@/lib/format'
import { colombiaToday } from '@/lib/logistics'
import { currentMonth, daysInMonth, monthRange } from '@/lib/meses'
import { ActionDialog, type ActionField } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill } from '@/components/admin/module-ui'
import { MonthNav } from '@/components/admin/month-nav'

const dayOf = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(d)
const WEEKDAYS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom']

const load = (month: string) => {
  const { from, to } = monthRange(month)
  return Promise.all([
    prisma.publication.findMany({ where: { date: { gte: from, lt: to } }, orderBy: [{ date: 'asc' }, { code: 'asc' }], include: { campaign: { select: { code: true, name: true } } } }),
    prisma.campaign.findMany({ orderBy: { startDate: 'desc' }, take: 100, select: { id: true, code: true, name: true } }),
  ])
}
type Post = Awaited<ReturnType<typeof load>>[0][number]

/** El valor guardado siempre aparece en la lista, aunque ya no se ofrezca en registros nuevos. */
const withCurrent = (list: readonly string[], v?: string) => opts(v && !list.includes(v) ? [...list, v] : list)

function planFields(campaigns: { id: string; code: string; name: string }[], day: string, p?: Post): ActionField[] {
  return [
    { name: 'date', label: 'Fecha', type: 'date', required: true, defaultValue: day },
    { name: 'network', label: 'Red', type: 'select', required: true, options: withCurrent(POST_NETWORKS, p?.network), defaultValue: p?.network },
    { name: 'format', label: 'Formato', type: 'select', required: true, options: withCurrent(POST_FORMATS, p?.format), defaultValue: p?.format },
    { name: 'paid', label: 'Con pauta', type: 'select', required: true, options: opts(['No', 'Sí']), defaultValue: p?.paid ? 'Sí' : 'No' },
    { name: 'campaignId', label: 'Campaña', type: 'select', full: true, placeholder: 'Sin campaña', options: campaigns.map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` })), defaultValue: p?.campaignId ?? '' },
    { name: 'topic', label: 'Tema', required: true, full: true, defaultValue: p?.topic },
    { name: 'text', label: 'Texto', type: 'textarea', required: true, defaultValue: p?.text },
  ]
}

export async function PostsTab({ month, canManage }: { month: string; canManage: boolean }) {
  let posts: Post[]
  let campaigns: Awaited<ReturnType<typeof load>>[1]
  try {
    ;[posts, campaigns] = await load(month)
  } catch (e) {
    console.error('No se pudieron cargar las publicaciones', e)
    return <LoadError what="las publicaciones" />
  }
  const today = colombiaToday()
  const byDay = new Map<string, Post[]>()
  for (const p of posts) byDay.set(dayOf(p.date), [...(byDay.get(dayOf(p.date)) ?? []), p])
  const days = Array.from({ length: daysInMonth(month) }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
  const offset = (new Date(`${month}-01T12:00:00Z`).getUTCDay() + 6) % 7
  const n = (v: number | null) => (v === null ? '—' : formatInt(v))

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthNav month={month} base="/admin/marketing?vista=publicaciones" />
        {canManage && (
          <ActionDialog label="Programar publicación" title="Programar publicación" description="Queda en el calendario del equipo. La plataforma no publica en la red por usted." endpoint="/api/marketing/publicaciones" submitLabel="Agregar al calendario"
            fields={planFields(campaigns, month === currentMonth() ? today : `${month}-01`)} />
        )}
      </div>

      {/* En el celular se usa la lista de abajo: siete columnas no caben. */}
      <section aria-label="Calendario" className="surface-card hidden overflow-hidden md:block">
        <div className="grid grid-cols-7 bg-muted/60 text-center text-xs font-semibold text-muted-foreground">{WEEKDAYS.map((d) => <span key={d} className="py-2">{d}</span>)}</div>
        <div className="grid grid-cols-7">
          {Array.from({ length: offset }, (_, i) => <div key={`v${i}`} className="border-t border-border/60 bg-muted/20" />)}
          {days.map((d) => (
            <div key={d} className="min-h-24 min-w-0 space-y-1 border-l border-t border-border/60 p-1.5">
              <p className={`text-xs ${d === today ? 'inline-grid h-5 w-5 place-items-center rounded-full bg-electric font-bold text-white' : 'text-muted-foreground'}`}>{Number(d.slice(8))}</p>
              {(byDay.get(d) ?? []).map((p) => (
                <p key={p.id} title={`${p.network} · ${p.format}: ${p.text}`} className={`truncate rounded px-1.5 py-0.5 text-[11px] ${p.paid ? 'bg-orange/10 text-orange-dark dark:text-orange-light' : 'bg-electric/10 text-electric dark:text-blue-300'}`}>{p.network} · {p.topic}</p>
              ))}
            </div>
          ))}
        </div>
        <p className="border-t px-4 py-2 text-xs text-muted-foreground"><span className="text-electric dark:text-blue-300">Azul</span>: orgánica. <span className="text-orange-dark dark:text-orange-light">Naranja</span>: con pauta.</p>
      </section>

      <DataTable
        title={`Publicaciones del mes (${posts.length})`}
        columns={['Fecha', 'Publicación', 'Campaña', 'Alcance', 'Interacciones', 'Clics', 'Acciones']}
        minWidth={980}
        empty="No hay publicaciones en este mes."
        rows={posts.map((p) => {
          const day = dayOf(p.date)
          const upcoming = day >= today
          return {
            key: p.id,
            cells: [
              <div key="d" className="whitespace-nowrap text-xs"><p className="font-semibold">{day.slice(8)}/{day.slice(5, 7)}</p>{upcoming ? <Pill tone="electric">{day === today ? 'Hoy' : 'Programada'}</Pill> : p.reach === null && <Pill tone="orange">Sin resultados</Pill>}</div>,
              <div key="p" className="max-w-sm text-xs"><p className="font-semibold">{p.topic}</p><p className="text-muted-foreground">{p.code} · {p.network} · {p.format}{p.paid ? ' · con pauta' : ''}</p><p className="mt-1 line-clamp-2">{p.text}</p></div>,
              <span key="c" className="text-xs">{p.campaign ? `${p.campaign.code} · ${p.campaign.name}` : '—'}</span>,
              <span key="r" className="text-xs">{n(p.reach)}</span>,
              <span key="i" className="text-xs">{n(p.interactions)}</span>,
              <span key="l" className="text-xs">{n(p.linkClicks)}</span>,
              <div key="a" className="flex flex-wrap gap-2">
                {canManage && (
                  <>
                    {(day <= today) && (
                      <ActionDialog label="Resultados" title={`Resultados de ${p.code}`} description="Copie los números que muestra la red. Deje vacío lo que no tenga: vacío no es cero." endpoint={`/api/marketing/publicaciones/${p.id}`} method="PATCH" sendEmpty icon="clipboard" variant="outline" size="sm" submitLabel="Guardar resultados"
                        fields={([['reach', 'Alcance', p.reach], ['likes', 'Me gusta', p.likes], ['comments', 'Comentarios', p.comments], ['shares', 'Compartidos', p.shares], ['saves', 'Guardados', p.saves], ['linkClicks', 'Clics en el enlace', p.linkClicks], ['directMessages', 'Mensajes directos', p.directMessages]] as const).map(([name, label, v]) => ({ name, label, type: 'number' as const, defaultValue: v === null ? '' : String(v) }))} />
                    )}
                    <ActionDialog label="Editar" title={`Editar ${p.code}`} endpoint={`/api/marketing/publicaciones/${p.id}`} method="PATCH" sendEmpty icon="check" variant="outline" size="sm" fields={planFields(campaigns, day, p)} submitLabel="Guardar" />
                    {upcoming && p.reach === null && <ActionDialog label="Quitar" title={`Quitar ${p.code} del calendario`} description={`«${p.topic}» en ${p.network}. Esta acción no se puede deshacer.`} endpoint={`/api/marketing/publicaciones/${p.id}`} method="DELETE" icon="power" variant="outline" size="sm" fields={[]} submitLabel="Quitar" />}
                  </>
                )}
              </div>,
            ],
          }
        })}
      />
    </div>
  )
}
