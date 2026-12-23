import Link from 'next/link'
import { Download } from 'lucide-react'
import { DataTable, LoadError, Pill } from '@/components/admin/module-ui'
import { AUDIT_PAGE, actionLabel, auditFilters, auditSearch, auditWhere, detailText, type AuditQuery } from '@/lib/auditoria'
import { prisma } from '@/lib/db'
import { formatDateTime, formatInt } from '@/lib/format'

const BASE = '/admin/configuracion'
const field = 'h-10 w-full rounded-lg border bg-background px-3 text-sm'
const pageLink = 'rounded-lg border bg-background px-3 py-1.5 text-sm font-medium hover:bg-muted'

async function load(where: ReturnType<typeof auditWhere>, page: number) {
  try {
    const [total, logs, entities, actions] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({
        where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * AUDIT_PAGE, take: AUDIT_PAGE,
        select: { id: true, userName: true, action: true, entity: true, entityId: true, details: true, createdAt: true },
      }),
      prisma.auditLog.groupBy({ by: ['entity'], orderBy: { entity: 'asc' } }),
      prisma.auditLog.groupBy({ by: ['action'], orderBy: { action: 'asc' } }),
    ])
    return { total, logs, entities: entities.map((e) => e.entity), actions: actions.map((a) => a.action) }
  } catch (e) {
    console.error('No se pudo cargar la auditoría', e)
    return null
  }
}

export async function AuditoriaTab({ query }: { query: AuditQuery }) {
  const f = auditFilters(query)
  const page = Math.min(1000, Math.max(1, Math.trunc(Number(query.pagina)) || 1))
  const data = await load(auditWhere(f), page)
  if (!data) return <LoadError what="la auditoría" />
  const { total, logs, entities, actions } = data
  const pages = Math.max(1, Math.ceil(total / AUDIT_PAGE))
  const filtered = Object.values(f).some(Boolean)
  const href = (n: number) => `${BASE}?${auditSearch(f, { vista: 'auditoria', pagina: String(n) })}`

  return (
    <div className="space-y-4">
      <form method="get" action={BASE} className="surface-card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5" aria-label="Filtros de auditoría">
        <input type="hidden" name="vista" value="auditoria" />
        <label className="space-y-1 text-xs font-medium text-muted-foreground">Usuario
          <input name="usuario" defaultValue={f.usuario} placeholder="Nombre o correo" className={`${field} text-foreground`} />
        </label>
        <label className="space-y-1 text-xs font-medium text-muted-foreground">Acción
          <select name="accion" defaultValue={f.accion} className={`${field} text-foreground`}>
            <option value="">Todas</option>
            {actions.map((a) => <option key={a} value={a}>{actionLabel(a)}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs font-medium text-muted-foreground">Entidad
          <select name="entidad" defaultValue={f.entidad} className={`${field} text-foreground`}>
            <option value="">Todas</option>
            {entities.map((e) => <option key={e} value={e}>{e}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs font-medium text-muted-foreground">Desde
          <input type="date" name="desde" defaultValue={f.desde} className={`${field} text-foreground`} />
        </label>
        <label className="space-y-1 text-xs font-medium text-muted-foreground">Hasta
          <input type="date" name="hasta" defaultValue={f.hasta} className={`${field} text-foreground`} />
        </label>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-5">
          <button type="submit" className="h-10 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:opacity-90">Filtrar</button>
          {filtered && <Link href={`${BASE}?vista=auditoria`} className="text-sm font-medium text-electric hover:underline">Quitar filtros</Link>}
          <a href={`/api/auditoria/exportar?${auditSearch(f)}`} className="ml-auto inline-flex h-10 items-center gap-2 rounded-lg border bg-background px-4 text-sm font-medium hover:bg-muted">
            <Download className="h-4 w-4" /> Descargar CSV
          </a>
        </div>
      </form>
      <DataTable
        title={`Bitácora de auditoría (${formatInt(total)})`}
        subtitle={pages > 1 ? `Página ${formatInt(page)} de ${formatInt(pages)}, de la más reciente a la más antigua.` : undefined}
        columns={['Fecha', 'Usuario', 'Acción', 'Entidad', 'Detalle']}
        minWidth={860}
        empty="No hay registros de auditoría para estos filtros."
        rows={logs.map((l) => ({
          key: l.id,
          cells: [
            <span key="f" className="whitespace-nowrap text-xs">{formatDateTime(l.createdAt)}</span>,
            <span key="u" className="text-xs">{l.userName ?? 'Sistema'}</span>,
            <Pill key="a" tone={/FALLID|ERROR/.test(l.action) ? 'red' : 'navy'}>{actionLabel(l.action)}</Pill>,
            <div key="e" className="text-xs">{l.entity}{l.entityId && <p className="max-w-[160px] truncate font-mono text-muted-foreground" title={l.entityId}>{l.entityId}</p>}</div>,
            <span key="d" className="block min-w-[200px] text-xs text-muted-foreground [overflow-wrap:anywhere]">{detailText(l.details, 300) || '—'}</span>,
          ],
        }))}
      />
      {(pages > 1 || page > 1) && (
        <nav aria-label="Páginas" className="flex justify-between">
          {page > 1 ? <Link href={href(Math.min(page - 1, pages))} className={pageLink}>Más recientes</Link> : <span />}
          {page < pages && <Link href={href(page + 1)} className={pageLink}>Más antiguos</Link>}
        </nav>
      )}
    </div>
  )
}
