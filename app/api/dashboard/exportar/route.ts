import { apiGuard, audit } from '@/lib/authz'
import { serverError } from '@/lib/api'
import { csvResponse } from '@/lib/csv'
import { dashboardPayload } from '@/lib/dashboard-data'
import { dashboardRows } from '@/lib/dashboard-export'
import { formatDateTime } from '@/lib/format'
import { colombiaToday } from '@/lib/logistics'

export const dynamic = 'force-dynamic'

/** Descarga el tablero en CSV (dashboard.export), con el mismo alcance de datos que ve la persona. */
export async function GET() {
  const g = await apiGuard('dashboard.export')
  if (!g.ok) return g.response
  try {
    const rows = dashboardRows(await dashboardPayload(g.user), formatDateTime(new Date()))
    await audit(g.user, 'EXPORTAR_TABLERO', 'Dashboard', undefined, { filas: rows.length })
    return csvResponse(rows, `tablero-${colombiaToday()}.csv`)
  } catch (e) {
    return serverError('Error exportando el tablero', e)
  }
}
