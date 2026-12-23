import { formatCOP } from '@/lib/format'
import { currentMonth, monthName } from '@/lib/meses'
import { ownGoal, teamGoals, type GoalStatus } from '@/lib/metas'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill, type PillTone } from '@/components/admin/module-ui'
import { MonthNav } from '@/components/admin/month-nav'

const STATUS: Record<GoalStatus, { label: string; tone: PillTone }> = {
  CUMPLIDA: { label: 'Cumplida', tone: 'turquoise' },
  EN_RITMO: { label: 'En ritmo', tone: 'electric' },
  ATRASADA: { label: 'Por debajo del ritmo', tone: 'orange' },
  NO_CUMPLIDA: { label: 'No cumplida', tone: 'red' },
  POR_INICIAR: { label: 'Por iniciar', tone: 'muted' },
  SIN_META: { label: 'Sin meta', tone: 'muted' },
}
const pct = (n: number) => `${Math.round(n * 100).toLocaleString('es-CO')} %`

/** Barra de avance; la marca vertical es lo esperado a hoy. */
function Progress({ value, expected, label }: { value: number; expected: number; label: string }) {
  return (
    <div className="relative h-2.5 w-full rounded-full bg-muted" role="img" aria-label={label}>
      <div className="h-2.5 rounded-full bg-electric" style={{ width: `${Math.min(100, value * 100)}%` }} />
      {expected > 0 && expected < 1 && <span className="absolute -top-1 h-[18px] w-0.5 bg-foreground/60" style={{ left: `${expected * 100}%` }} />}
    </div>
  )
}

export async function GoalsTab({ month, canGoal }: { month: string; canGoal: boolean }) {
  let data: Awaited<ReturnType<typeof teamGoals>>
  try {
    data = await teamGoals(month)
  } catch (e) {
    console.error('No se pudieron cargar las metas', e)
    return <LoadError what="las metas" />
  }
  const { rows, unassigned, progress } = data
  const goal = rows.reduce((s, r) => s + (r.goal ?? 0), 0)
  const sales = rows.reduce((s, r) => s + r.sales, 0)
  const withGoal = rows.filter((r) => r.goal).reduce((s, r) => s + r.sales, 0)
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MonthNav month={month} base="/admin/bi?vista=metas" />
        {canGoal && rows.length > 0 && (
          <ActionDialog
            label="Fijar metas"
            title={`Metas de ${monthName(month)}`}
            description="Ventas sin IVA por asesor. Si el mes no tiene metas, se propone la del mes anterior. Deje vacío para quitar una meta."
            endpoint="/api/indicadores/metas-asesor"
            method="PATCH"
            icon="check"
            fixed={{ mes: month }}
            sendEmpty
            fields={rows.map((r) => ({ name: `meta_${r.code}`, label: `${r.name} (COP)`, type: 'number' as const, defaultValue: String(r.goal ?? (goal ? '' : r.previousGoal ?? '')) }))}
            submitLabel="Guardar metas"
          />
        )}
      </div>
      <section className="grid gap-4 sm:grid-cols-3">
        <div className="surface-card p-5"><p className="text-xs text-muted-foreground">Meta del equipo</p><p className="text-2xl font-bold">{goal ? formatCOP(goal) : 'Sin definir'}</p></div>
        <div className="surface-card p-5"><p className="text-xs text-muted-foreground">Ventas del equipo sin IVA</p><p className="text-2xl font-bold">{formatCOP(sales)}</p></div>
        <div className="surface-card p-5"><p className="text-xs text-muted-foreground">Cumplimiento de quienes tienen meta</p><p className="text-2xl font-bold">{goal ? pct(withGoal / goal) : '—'}</p>{progress > 0 && progress < 1 && <p className="mt-1 text-xs text-muted-foreground">Ha pasado el {pct(progress)} del mes.</p>}</div>
      </section>
      <DataTable
        title="Avance por asesor"
        subtitle={`Pedidos del mes que salieron de una cotización del asesor, sin cancelados ni devueltos. ${unassigned.orders ? `Aparte hay ${unassigned.orders} pedido(s) por ${formatCOP(unassigned.sales)} sin asesor.` : ''}`}
        columns={['Asesor', 'Meta', 'Ventas', 'Pedidos', 'Avance', 'Estado']}
        minWidth={820}
        empty="No hay asesores con código de colaborador ni ventas en este mes."
        rows={rows.map((r) => ({
          key: r.code,
          cells: [
            <div key="n" className="text-xs"><p className="font-semibold">{r.name}</p><p className="text-muted-foreground">{r.code}{r.active ? '' : ' · sin usuario activo'}</p></div>,
            <span key="g" className="whitespace-nowrap text-xs">{r.goal ? formatCOP(r.goal) : '—'}</span>,
            <span key="s" className="whitespace-nowrap text-xs font-semibold">{formatCOP(r.sales)}</span>,
            <span key="o" className="text-xs">{r.orders}</span>,
            r.pct === null ? <span key="p" className="text-xs text-muted-foreground">—</span> : <div key="p" className="min-w-[9rem] space-y-1"><Progress value={r.pct} expected={progress} label={`${pct(r.pct)} de la meta`} /><p className="text-xs">{pct(r.pct)}</p></div>,
            <Pill key="e" tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Pill>,
          ],
        }))}
      />
    </div>
  )
}

/** Meta del mes de quien consulta. No aparece si no tiene meta. */
export async function MyGoal({ code }: { code: string | null }) {
  const month = currentMonth()
  const g = await ownGoal(code, month).catch((e) => {
    console.error('No se pudo calcular la meta propia', e)
    return null
  })
  if (!g) return null
  const st = STATUS[g.status]
  return (
    <section aria-label="Mi meta del mes" className="px-4 pt-4 sm:px-6 lg:px-8">
      <div className="surface-card space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Mi meta de {monthName(month)}</h2>
          <Pill tone={st.tone}>{st.label}</Pill>
        </div>
        <Progress value={g.pct ?? 0} expected={g.progress} label={`${pct(g.pct ?? 0)} de la meta`} />
        <p className="text-sm"><strong>{formatCOP(g.sales)}</strong> de {formatCOP(g.goal)} ({pct(g.pct ?? 0)}){g.sales < g.goal ? `. Faltan ${formatCOP(g.goal - g.sales)}.` : '.'}</p>
      </div>
    </section>
  )
}
