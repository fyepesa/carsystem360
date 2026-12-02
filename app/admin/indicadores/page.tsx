import type { Metadata } from 'next'
import { requireStaff } from '@/lib/authz'
import { hasPermission } from '@/lib/rbac'
import { getKpis } from '@/lib/kpis'
import type { Estado, KpiValue, Unidad } from '@/lib/kpi-rules'
import { ActionDialog } from '@/components/admin/action-dialog'
import { LoadError, ModuleHeader, Pill, RoleActions, type PillTone } from '@/components/admin/module-ui'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Indicadores' }

const ESTADO: Record<Estado, { label: string; tone: PillTone; bar: string }> = {
  verde: { label: 'Cumple la meta', tone: 'turquoise', bar: 'bg-emerald-500' },
  amarillo: { label: 'Mejora la línea base', tone: 'orange', bar: 'bg-amber-500' },
  rojo: { label: 'No cumple la meta', tone: 'red', bar: 'bg-red-500' },
  sin_datos: { label: 'Sin datos aún', tone: 'muted', bar: 'bg-muted-foreground/40' },
}

function fmt(v: number | null, u: Unidad): string {
  if (v === null) return 'Sin registro'
  const n = v.toLocaleString('es-CO', { maximumFractionDigits: u === 'x' ? 2 : 1 })
  return u === 'h' ? `${n} h` : u === '%' ? `${n} %` : `${n}×`
}

function KpiCard({ k, canGoal }: { k: KpiValue; canGoal: boolean }) {
  const e = ESTADO[k.estado]
  return (
    <article className="surface-card flex flex-col gap-3 p-5">
      <div className={`h-1 w-full rounded-full ${e.bar}`} aria-hidden />
      <header className="flex items-start justify-between gap-2">
        <h2 className="text-sm font-semibold leading-snug">{k.nombre}</h2>
        <Pill tone={e.tone}>{e.label}</Pill>
      </header>
      <p className="text-3xl font-bold tracking-tight">{fmt(k.actual, k.unidad)}</p>
      <dl className="grid grid-cols-3 gap-2 text-xs">
        <div><dt className="text-muted-foreground">Línea base</dt><dd className="font-medium">{fmt(k.lineaBase, k.unidad)}</dd></div>
        <div><dt className="text-muted-foreground">Meta ({k.sentido === 'menor' ? 'menor o igual' : 'mayor o igual'})</dt><dd className="font-medium">{fmt(k.meta, k.unidad)}</dd></div>
        <div><dt className="text-muted-foreground">Casos</dt><dd className="font-medium">{k.n}</dd></div>
      </dl>
      {k.detalle.length > 0 && (
        <table className="w-full text-xs">
          <thead><tr className="text-left text-muted-foreground"><th className="font-normal">Detalle</th><th className="font-normal">Base</th><th className="font-normal">Actual</th></tr></thead>
          <tbody>
            {k.detalle.map((d) => (
              <tr key={d.etiqueta} className="border-t"><td className="py-1">{d.etiqueta}</td><td>{k.id === 'respuestas_automaticas' ? (d.lineaBase ?? '—') : fmt(d.lineaBase, k.unidad)}</td><td>{k.id === 'respuestas_automaticas' ? (d.actual ?? '—') : fmt(d.actual, k.unidad)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="text-xs text-muted-foreground">{k.descripcion}{k.nota ? ` ${k.nota}` : ''}</p>
      <footer className="mt-auto flex items-center justify-between gap-2 pt-1 text-xs text-muted-foreground">
        <span>Meta: {k.responsableMeta}</span>
        {canGoal && (
          <ActionDialog
            label="Meta" title={`Meta de «${k.nombre}»`} description={`Unidad: ${k.unidad === 'h' ? 'horas' : k.unidad === '%' ? 'porcentaje' : 'veces la inversión'}. Queda en la auditoría.`}
            endpoint={`/api/indicadores/metas/${k.id}`} method="PATCH" icon="check" variant="outline" size="sm" submitLabel="Guardar meta"
            fields={[
              { name: 'meta', label: 'Meta', type: 'number', required: true, defaultValue: String(k.meta) },
              { name: 'motivo', label: 'Motivo (opcional)', full: true },
            ]}
          />
        )}
      </footer>
    </article>
  )
}

export default async function IndicadoresPage() {
  const user = await requireStaff('bi.view', '/admin/indicadores')
  const canGoal = hasPermission(user.role, 'kpi.goals')
  let kpis: KpiValue[] = []
  let failed = false
  try {
    kpis = await getKpis()
  } catch (e) {
    console.error('No se pudieron calcular los indicadores', e)
    failed = true
  }
  const count = (s: Estado) => kpis.filter((k) => k.estado === s).length

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <ModuleHeader
        icon="Gauge"
        title="Indicadores del MVP"
        description="Los nueve indicadores de la guía, cada uno frente a su línea base (expediente histórico) y su meta. El valor actual cuenta solo lo registrado por el MVP."
      />
      <RoleActions items={[
        { label: 'Consultar indicadores', allowed: true },
        { label: 'Fijar metas', allowed: canGoal },
      ]} />
      {failed ? (
        <LoadError what="los indicadores" />
      ) : (
        <>
          <section className="flex flex-wrap gap-2 text-sm">
            <Pill tone="turquoise">{count('verde')} cumplen</Pill>
            <Pill tone="orange">{count('amarillo')} mejoran</Pill>
            <Pill tone="red">{count('rojo')} no cumplen</Pill>
            <Pill>{count('sin_datos')} sin datos</Pill>
          </section>
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {kpis.map((k) => <KpiCard key={k.id} k={k} canGoal={canGoal} />)}
          </section>
          <section className="surface-card space-y-2 p-5 text-sm">
            <h2 className="font-semibold">Conexión con Power BI (solo lectura)</h2>
            <p className="text-muted-foreground">
              En Power BI Desktop: Obtener datos → Web → Avanzado. URL <code className="rounded bg-muted px-1">/api/indicadores?formato=tabla</code> (también{' '}
              <code className="rounded bg-muted px-1">formato=detalle</code> y <code className="rounded bg-muted px-1">formato=cotizaciones</code>) y encabezado{' '}
              <code className="rounded bg-muted px-1">Authorization: Bearer &lt;clave&gt;</code>. La clave vive en la variable <code className="rounded bg-muted px-1">BI_READONLY_TOKEN</code> del servidor; nunca se publica en la página. Paso a paso en <code className="rounded bg-muted px-1">docs/powerbi.md</code>.
            </p>
          </section>
        </>
      )}
    </div>
  )
}
