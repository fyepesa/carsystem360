'use client'

import { use, useMemo } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { Dashboard, useDashboardData, type DashboardPayload, type VizManifest } from '@/components/viz/dashboard'

type Summary = Record<string, string | number>

function buildManifest(s: Summary): VizManifest {
  const t = (k: string, fallback = '') => String(s?.[k] ?? fallback)
  const nocost = Number(s?.nocost ?? 0)
  return {
    title: t('title', 'Rentabilidad, clientes e inventario'),
    eyebrow: 'Carsystem Repuestos S.A.S. · Inteligencia de negocios',
    subtitle: `Ventas de pedidos no cancelados (sin IVA). El margen se estima con el costo actual del catálogo${nocost ? `; ${nocost} líneas sin costo registrado` : ''}.`,
    theme: 'auto',
    sources: [
      { id: 'db', label: 'Base de datos CARSYSTEM 360°' },
      { id: 'csv', label: 'Archivo de campañas (atribución reportada)' },
    ],
    colors: { margen: 'accent', costo: 'ink' },
    tiles: [
      { id: 'kpi_ventas', type: 'kpi', span: 3, data: 'kpis', where: { metric: 'ventas' }, accent: 'accent' },
      { id: 'kpi_margen', type: 'kpi', span: 3, data: 'kpis', where: { metric: 'margen' }, accent: 'pos' },
      { id: 'kpi_ticket', type: 'kpi', span: 3, data: 'kpis', where: { metric: 'ticket' }, accent: 'accent' },
      { id: 'kpi_inventario', type: 'kpi', span: 3, data: 'kpis', where: { metric: 'inventario' }, accent: 'accent' },
      {
        id: 'mensual',
        type: 'area',
        span: 8,
        title: 'Ventas mensuales: costo y margen bruto',
        subtitle: 'Costo + margen = ventas sin IVA · COP',
        insight: t('hero'),
        data: 'monthly',
        x: 'mes',
        series: [
          { field: 'costo', label: 'Costo estimado' },
          { field: 'margen', label: 'Margen bruto' },
        ],
        stacked: true,
        end_values: true,
        format: 'currency_compact',
        source: 'db',
      },
      {
        id: 'categorias',
        type: 'bar',
        span: 4,
        title: 'Ventas por categoría',
        subtitle: 'COP sin IVA',
        insight: t('categories'),
        data: 'categories',
        category: 'categoria',
        value: 'ventas',
        sort: 'desc',
        format: 'currency_compact',
        source: 'db',
      },
      {
        id: 'productos',
        type: 'bubble',
        span: 7,
        title: 'Productos: ventas vs margen',
        subtitle: 'Cada burbuja es un SKU · tamaño = unidades vendidas',
        insight: t('products'),
        data: 'products',
        category: 'producto',
        x: 'ventas',
        y: 'margen',
        size: 'unidades',
        x_label: 'Ventas (COP)',
        y_label: 'Margen bruto',
        size_label: 'Unidades',
        x_format: 'currency_compact',
        y_format: 'percent',
        size_format: 'integer',
        label_top: 5,
        source: 'db',
      },
      {
        id: 'clientes',
        type: 'lollipop',
        span: 5,
        title: 'Principales clientes',
        subtitle: 'Top 10 por ventas sin IVA',
        insight: t('customers'),
        data: 'customers',
        category: 'cliente',
        value: 'ventas',
        format: 'currency_compact',
        source: 'db',
      },
      {
        id: 'campanas',
        type: 'table',
        span: 12,
        title: 'Retorno de campañas de marketing',
        subtitle: 'Inversión vs ventas atribuidas según el archivo de campañas',
        insight: t('campaigns'),
        data: 'campaigns',
        columns: [
          { field: 'campana', label: 'Campaña' },
          { field: 'canal', label: 'Canal' },
          { field: 'inversion', label: 'Inversión', format: 'currency_compact' },
          { field: 'ventas', label: 'Ventas atribuidas', format: 'currency_compact', bar: true },
          { field: 'pedidos', label: 'Ventas (n.º)', format: 'integer' },
          { field: 'retorno', label: 'Retorno' },
        ],
        sort: { field: 'ventas', dir: 'desc' },
        source: 'csv',
      },
      {
        id: 'reposicion',
        type: 'table',
        span: 12,
        title: 'Reposición de inventario',
        subtitle: 'Disponible = stock del sistema − reservado, frente al stock mínimo',
        insight: t('stock'),
        data: 'stock',
        columns: [
          { field: 'sku', label: 'SKU' },
          { field: 'producto', label: 'Producto' },
          { field: 'disponible', label: 'Disponible', format: 'integer' },
          { field: 'minimo', label: 'Mínimo', format: 'integer' },
          { field: 'valor_costo', label: 'Valor a costo', format: 'currency_compact', bar: true },
          { field: 'estado', label: 'Estado', format: 'status' },
        ],
        status_map: {
          Agotado: { tone: 'at-risk', label: 'Agotado' },
          Reponer: { tone: 'watch', label: 'Reponer' },
          Suficiente: { tone: 'healthy', label: 'Suficiente' },
        },
        sort: { field: 'disponible', dir: 'asc' },
        source: 'db',
      },
    ],
  }
}

export function BiView({ initialData }: { initialData: Promise<DashboardPayload | null> }) {
  // Primera carga: la promesa la inicia la página en el servidor; `use` espera dentro del Suspense de la página.
  const initial = use(initialData)
  const { data, dataAsOf, error } = useDashboardData('/api/bi', 5 * 60_000, initial)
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
