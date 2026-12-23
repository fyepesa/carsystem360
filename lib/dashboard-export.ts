// Tablero en filas para CSV. Solo incluye los bloques que la persona puede ver: parte de dashboardPayload.
import type { DashboardPayload } from '@/components/viz/dashboard'
import type { CsvValue } from '@/lib/csv'

const SECTIONS: { key: string; title: string; columns: [field: string, label: string][] }[] = [
  { key: 'kpis', title: 'Indicadores', columns: [['label', 'Indicador'], ['value', 'Valor'], ['delta', 'Variación'], ['delta_label', 'Comparación']] },
  { key: 'weekly', title: 'Valor cotizado por semana (COP)', columns: [['semana', 'Semana'], ['ganado', 'Ganado'], ['perdido', 'Perdido']] },
  { key: 'funnel', title: 'Del contacto al pedido', columns: [['etapa', 'Etapa'], ['valor', 'Cantidad']] },
  { key: 'loss', title: 'Motivos de pérdida', columns: [['motivo', 'Motivo'], ['cotizaciones', 'Cotizaciones']] },
  { key: 'channels', title: 'Canales de entrada', columns: [['canal', 'Canal'], ['cotizaciones', 'Cotizaciones']] },
  { key: 'advisors', title: 'Ventas por asesor (COP)', columns: [['asesor', 'Asesor'], ['ventas', 'Ventas'], ['pedidos', 'Pedidos']] },
  { key: 'response', title: 'Primera respuesta por canal', columns: [['canal', 'Canal'], ['minutos', 'Minutos'], ['interacciones', 'Interacciones']] },
  { key: 'inventory', title: 'Diferencias del conteo físico', columns: [['sku', 'SKU'], ['producto', 'Producto'], ['sistema', 'Sistema'], ['fisico', 'Físico'], ['diferencia', 'Diferencia'], ['estado', 'Estado']] },
]

export function dashboardRows(payload: DashboardPayload, stamp: string): CsvValue[][] {
  const rows: CsvValue[][] = [['CARSYSTEM 360°: tablero de indicadores'], ['Generado', stamp]]
  for (const s of SECTIONS) {
    const data = (payload.data?.[s.key] ?? []) as Record<string, unknown>[]
    if (!data.length) continue
    rows.push([], [s.title], s.columns.map(([, label]) => label))
    for (const r of data) rows.push(s.columns.map(([f]) => {
      const v = r[f]
      return typeof v === 'number' ? Math.round(v * 10_000) / 10_000 : v === null || v === undefined ? '' : String(v)
    }))
  }
  return rows
}
