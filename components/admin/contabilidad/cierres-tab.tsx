import { prisma } from '@/lib/db'
import { formatDateTime, formatInt } from '@/lib/format'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill } from '@/components/admin/module-ui'
import { Note } from '@/components/admin/contabilidad/ui'

function lastMonths(n: number): string[] {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date())
  let y = Number(today.slice(0, 4))
  let m = Number(today.slice(5, 7))
  const out: string[] = []
  for (let i = 0; i < n; i++) {
    out.push(`${y}-${String(m).padStart(2, '0')}`)
    m--
    if (m === 0) { m = 12; y-- }
  }
  return out
}

export async function CierresTab(props: Parameters<typeof renderCierresTab>[0]) {
  return renderCierresTab(props).catch((e: unknown) => {
    console.error('No se pudieron cargar los cierres', e)
    return <LoadError what="los cierres" />
  })
}

async function renderCierresTab({ canClose }: { canClose: boolean }) {
  const [periods, counts, closings] = await Promise.all([
    prisma.accountingPeriod.findMany(),
    prisma.journalEntry.groupBy({ by: ['period'], where: { status: 'CONTABILIZADO' }, _count: { _all: true } }),
    prisma.journalEntry.findMany({ where: { type: 'CI', status: 'CONTABILIZADO' }, select: { number: true, date: true, description: true }, orderBy: { date: 'desc' } }),
  ])
  const byPeriod = new Map(periods.map((p) => [p.period, p]))
  const countMap = new Map(counts.map((c) => [c.period, c._count._all]))
  const keys = [...new Set([...lastMonths(12), ...periods.map((p) => p.period), ...counts.map((c) => c.period)])].sort().reverse()
  const thisYear = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date()).slice(0, 4))
  return (
    <div className="space-y-4">
      <Note>Cerrar un periodo impide registrar, anular o reenviar documentos con fecha en ese mes; antes de cerrar se contabiliza todo lo pendiente. El cierre anual cancela ingresos, costos y gastos contra 5905 y lleva el resultado a 3605 (utilidad) o 3610 (pérdida), con fecha 31 de diciembre.</Note>
      {canClose && (
        <div className="flex flex-wrap gap-2">
          <ActionDialog label="Cierre anual" title="Comprobante de cierre del ejercicio" description="Se genera una sola vez por año. Diciembre debe estar abierto. Después puede cerrar diciembre." endpoint="/api/contabilidad/periodos" fixed={{ action: 'cierre_anual' }} icon="clipboard" fields={[{ name: 'year', label: 'Año', type: 'number', required: true, defaultValue: String(thisYear - 1) }]} submitLabel="Generar cierre" />
        </div>
      )}
      <DataTable title="Periodos contables" columns={['Periodo', 'Comprobantes', 'Estado', ...(canClose ? ['Acciones'] : [])]} minWidth={700}
        rows={keys.map((k) => {
          const p = byPeriod.get(k)
          const closed = p?.status === 'CERRADO'
          return {
            key: k,
            cells: [
              <span key="p" className="font-mono text-xs">{k}</span>,
              <span key="c" className="text-xs">{formatInt(countMap.get(k) ?? 0)}</span>,
              <div key="s"><Pill tone={closed ? 'navy' : 'turquoise'}>{closed ? 'Cerrado' : 'Abierto'}</Pill>{closed && <p className="text-xs text-muted-foreground">{p?.closedBy} · {formatDateTime(p?.closedAt)}</p>}</div>,
              ...(canClose ? [closed
                ? <ActionDialog key="a" label="Reabrir" title={`Reabrir ${k}`} description="La reapertura queda en auditoría con su motivo." endpoint="/api/contabilidad/periodos" fixed={{ action: 'reabrir', period: k }} icon="power" variant="outline" size="sm" submitLabel="Reabrir" fields={[{ name: 'reason', label: 'Motivo', type: 'textarea', required: true }]} />
                : <ActionDialog key="a" label="Cerrar" title={`Cerrar ${k}`} description="Se contabiliza lo pendiente y el periodo queda bloqueado." endpoint="/api/contabilidad/periodos" fixed={{ action: 'cerrar', period: k }} icon="check" variant="outline" size="sm" submitLabel="Cerrar periodo" fields={[]} />] : []),
            ],
          }
        })} />
      <DataTable title="Cierres anuales" columns={['Comprobante', 'Fecha', 'Concepto']} minWidth={600} empty="Aún no hay cierres anuales."
        rows={closings.map((c) => ({ key: String(c.number), cells: [<span key="n" className="font-mono text-xs">CI-{c.number}</span>, <span key="d" className="text-xs">{formatDateTime(c.date)}</span>, <span key="t" className="text-xs">{c.description}</span>] }))} />
    </div>
  )
}
