'use client'

import { use, useMemo } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { Dashboard, useDashboardData, type DashboardPayload, type VizManifest } from '@/components/viz/dashboard'

type Summary = Record<string, string | number>

function buildManifest(s: Summary): VizManifest {
  const t = (k: string, fallback = '') => String(s?.[k] ?? fallback)
  const asesor = s?.scope === 'asesor'
  const commercial = Number(s?.commercial) === 1
  const inventory = Number(s?.inventoryVisible) === 1
  // Solo los bloques que el servidor entregó a este rol.
  const visible = (id?: string) => (id === 'kpi_inventario' || id === 'inventario' ? inventory : commercial)
  return {
    title: t('title', 'Indicadores comerciales y de inventario'),
    eyebrow: `Carsystem Repuestos S.A.S. · Histórico jul–sep 2026${asesor ? ' · Vista: sus cotizaciones' : ''}`,
    subtitle: commercial
      ? `Cotizaciones, pedidos${inventory ? ', interacciones e inventario' : ' e interacciones'} cargados desde los archivos fuente. Valores en COP sin IVA.${s?.pqr === undefined ? '' : ` PQR abiertas: ${t('pqr')}.`}`
      : 'Diferencias entre el stock del sistema y el conteo físico.',
    theme: 'auto',
    sources: [
      { id: 'db', label: 'Base de datos CARSYSTEM 360°' },
      { id: 'csv', label: 'Importación inicial de 8 archivos CSV' },
    ],
    colors: { ganado: 'accent', perdido: 'neg' },
    tiles: ([
      { id: 'kpi_ventas', type: 'kpi', span: 3, data: 'kpis', where: { metric: 'ventas' }, accent: 'accent' },
      { id: 'kpi_cierre', type: 'kpi', span: 3, data: 'kpis', where: { metric: 'cierre' }, accent: 'accent' },
      { id: 'kpi_cotizaciones', type: 'kpi', span: 3, data: 'kpis', where: { metric: 'cotizaciones' }, accent: 'accent' },
      { id: 'kpi_inventario', type: 'kpi', span: 3, data: 'kpis', where: { metric: 'inventario' }, accent: 'neg' },
      {
        id: 'semanal',
        type: 'area',
        span: 8,
        title: 'Valor cotizado por semana: ganado vs perdido',
        subtitle: 'Semanas (lunes) jul–sep 2026 · COP sin IVA',
        insight: t('hero'),
        data: 'weekly',
        x: 'semana',
        series: [
          { field: 'ganado', label: 'Ganado' },
          { field: 'perdido', label: 'Perdido' },
        ],
        stacked: true,
        end_values: true,
        format: 'currency_compact',
        source: 'db',
      },
      {
        id: 'embudo',
        type: 'funnel',
        span: 4,
        title: 'Del contacto al pedido',
        subtitle: 'Interacciones → cotizaciones → ganadas → pedidos',
        insight: t('funnel'),
        data: 'funnel',
        category: 'etapa',
        value: 'valor',
        source: 'db',
      },
      {
        id: 'perdidas',
        type: 'bar',
        span: 6,
        title: 'Por qué se pierden las cotizaciones',
        subtitle: 'Cotizaciones rechazadas o vencidas, por motivo',
        insight: t('loss'),
        data: 'loss',
        category: 'motivo',
        value: 'cotizaciones',
        sort: 'desc',
        format: 'integer',
        source: 'db',
      },
      {
        id: 'canales',
        type: 'bar',
        span: 6,
        title: 'Canales de entrada de cotizaciones',
        subtitle: 'Número de cotizaciones por canal',
        insight: t('channels'),
        data: 'channels',
        category: 'canal',
        value: 'cotizaciones',
        sort: 'desc',
        format: 'integer',
        source: 'db',
      },
      {
        id: 'asesores',
        type: 'bar',
        span: 6,
        title: 'Ventas por asesor',
        subtitle: 'Valor de pedidos asociados a la cotización de cada asesor',
        insight: t('advisors'),
        data: 'advisors',
        category: 'asesor',
        value: 'ventas',
        sort: 'desc',
        format: 'currency_compact',
        source: 'db',
      },
      {
        id: 'respuesta',
        type: 'bar',
        span: 6,
        title: 'Tiempo de primera respuesta por canal',
        subtitle: 'Promedio en minutos sobre interacciones registradas',
        insight: t('response'),
        data: 'response',
        category: 'canal',
        value: 'minutos',
        sort: 'desc',
        unit: 'min',
        source: 'db',
      },
      {
        id: 'inventario',
        type: 'table',
        span: 12,
        title: 'Diferencias del conteo físico por SKU',
        subtitle: 'Stock en sistema vs conteo físico · ninguna diferencia se ajusta automáticamente',
        insight: t('inventory'),
        data: 'inventory',
        columns: [
          { field: 'sku', label: 'SKU' },
          { field: 'producto', label: 'Producto' },
          { field: 'sistema', label: 'Sistema', format: 'integer' },
          { field: 'fisico', label: 'Físico', format: 'integer' },
          { field: 'diferencia', label: 'Diferencia', format: 'integer', bar: true },
          { field: 'estado', label: 'Estado', format: 'status' },
        ],
        status_map: {
          'Pendiente de investigación': { tone: 'watch', label: 'Pendiente de investigación' },
          'En investigación': { tone: 'watch', label: 'En investigación' },
          Justificada: { tone: 'healthy', label: 'Justificada' },
          'Ajuste autorizado': { tone: 'healthy', label: 'Ajuste autorizado' },
          'Sin diferencia': { tone: 'healthy', label: 'Sin diferencia' },
        },
        sort: { field: 'diferencia', dir: 'asc' },
        source: 'db',
      },
    ] satisfies VizManifest['tiles']).filter((x) => visible(x.id)),
  }
}

export function DashboardView({ initialData }: { initialData: Promise<DashboardPayload | null> }) {
  // Primera carga: la promesa la inicia la página en el servidor; `use` espera dentro del Suspense de la página.
  const initial = use(initialData)
  const { data, dataAsOf, error } = useDashboardData('/api/dashboard', 5 * 60_000, initial)
  const summary = (data?.summary?.[0] ?? null) as Summary | null
  const manifest = useMemo(() => (summary ? buildManifest(summary) : null), [summary])
  const ready = !!manifest && Object.keys(data ?? {}).length > 0

  return (
    <div className="min-h-[60vh]">
      {error && !ready && (
        <div className="mx-4 mt-4 flex items-center gap-2 rounded-lg bg-destructive/10 px-4 py-3 text-sm text-destructive sm:mx-6 lg:mx-8" role="alert">
          <AlertTriangle className="h-4 w-4" /> No fue posible cargar los indicadores ({error}). Intente recargar la página.
        </div>
      )}
      {!error && !ready && (
        <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Calculando indicadores…
        </div>
      )}
      {ready && manifest && <Dashboard manifest={manifest} data={data} dataAsOf={dataAsOf} className="min-h-screen" />}
    </div>
  )
}
