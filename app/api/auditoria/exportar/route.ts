import { apiGuard, audit } from '@/lib/authz'
import { serverError } from '@/lib/api'
import { AUDIT_EXPORT_MAX, auditFilters, auditWhere, detailText } from '@/lib/auditoria'
import { csvResponse } from '@/lib/csv'
import { prisma } from '@/lib/db'
import { formatDateTime } from '@/lib/format'
import { colombiaToday } from '@/lib/logistics'

export const dynamic = 'force-dynamic'

/** Descarga la bitácora filtrada en CSV (audit.view). */
export async function GET(req: Request) {
  const g = await apiGuard('audit.view')
  if (!g.ok) return g.response
  try {
    const f = auditFilters(Object.fromEntries(new URL(req.url).searchParams))
    const logs = await prisma.auditLog.findMany({ where: auditWhere(f), orderBy: { createdAt: 'desc' }, take: AUDIT_EXPORT_MAX + 1, include: { user: { select: { email: true } } } })
    const more = logs.length > AUDIT_EXPORT_MAX
    const rows = logs.slice(0, AUDIT_EXPORT_MAX).map((l) => [formatDateTime(l.createdAt), l.userName ?? 'Sistema', l.user?.email, l.action, l.entity, l.entityId, detailText(l.details, 2000)])
    if (more) rows.push([`Se muestran los ${AUDIT_EXPORT_MAX} registros más recientes. Reduzca el rango de fechas para ver los demás.`, null, null, '', '', null, ''])
    await audit(g.user, 'EXPORTAR_AUDITORIA', 'AuditLog', undefined, { filas: Math.min(logs.length, AUDIT_EXPORT_MAX), ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) })
    return csvResponse([['Fecha', 'Usuario', 'Correo', 'Acción', 'Entidad', 'Registro', 'Detalle'], ...rows], `auditoria-${colombiaToday()}.csv`)
  } catch (e) {
    return serverError('Error exportando la auditoría', e)
  }
}
