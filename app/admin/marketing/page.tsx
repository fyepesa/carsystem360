import type { Metadata } from 'next'
import { requireStaff } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { hasPermission } from '@/lib/rbac'
import { formatCOP, formatDate, formatInt } from '@/lib/format'
import { CAMPAIGN_CHANNELS, CAMPAIGN_TYPES, opts } from '@/lib/catalogs'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, ModuleHeader, Pill, RoleActions } from '@/components/admin/module-ui'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Marketing y Campañas' }

const num = (v: number | null) => (v === null || v === undefined ? 'No registrado' : formatInt(v))

export default async function MarketingPage() {
  const user = await requireStaff('marketing.view', '/admin/marketing')
  const canManage = hasPermission(user.role, 'marketing.manage')

  let rows: Awaited<ReturnType<typeof load>> = []
  let failed = false
  async function load() {
    return prisma.campaign.findMany({
      orderBy: [{ startDate: 'desc' }, { code: 'desc' }],
      select: {
        id: true, code: true, name: true, channel: true, type: true, startDate: true, endDate: true, objective: true, investment: true,
        reach: true, clicks: true, quotationsAttributed: true, salesAttributed: true, measurementNote: true, sourceFile: true,
        _count: { select: { interactions: true } },
      },
    })
  }
  try {
    rows = await load()
  } catch (e) {
    console.error('No se pudieron cargar las campañas', e)
    failed = true
  }
  const totalInvestment = rows.reduce((s, r) => s + Number(r.investment ?? 0), 0)

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <ModuleHeader
        icon="Megaphone"
        title="Marketing y Campañas"
        description="Campañas registradas, inversión y resultados medidos. Las cifras no registradas se muestran como tales."
        actions={
          canManage ? (
            <ActionDialog
              label="Registrar campaña"
              title="Registrar campaña"
              description="El código se asigna automáticamente. Los resultados (alcance, clics, ventas) quedan como pendientes hasta registrarlos con datos reales."
              endpoint="/api/marketing/campanas"
              icon="send"
              fields={[
                { name: 'name', label: 'Nombre de la campaña', required: true, full: true },
                { name: 'channel', label: 'Canal', type: 'select', required: true, options: opts(CAMPAIGN_CHANNELS) },
                { name: 'type', label: 'Tipo', type: 'select', required: true, options: opts(CAMPAIGN_TYPES) },
                { name: 'startDate', label: 'Fecha de inicio', type: 'date', required: true },
                { name: 'endDate', label: 'Fecha de fin', type: 'date' },
                { name: 'investment', label: 'Inversión (COP)', type: 'number', min: 0, defaultValue: '0' },
                { name: 'objective', label: 'Objetivo', type: 'textarea' },
              ]}
              submitLabel="Registrar campaña"
            />
          ) : undefined
        }
      />
      <RoleActions items={[{ label: 'Consultar campañas', allowed: true }, { label: 'Registrar campañas', allowed: canManage }]} />
      {failed ? (
        <LoadError what="las campañas" />
      ) : (
        <DataTable
          title={`Campañas (${rows.length})`}
          subtitle={`Inversión registrada total: ${formatCOP(totalInvestment)}.`}
          columns={['Código', 'Campaña', 'Canal / tipo', 'Vigencia', 'Inversión', 'Alcance / clics', 'Cotiz. / ventas atribuidas', 'Medición']}
          minWidth={1080}
          empty="No hay campañas registradas."
          rows={rows.map((r) => ({
            key: r.id,
            cells: [
              <span key="c" className="font-mono text-xs font-semibold">{r.code}</span>,
              <div key="n"><p className="font-medium">{r.name}</p>{r.objective && <p className="line-clamp-2 text-xs text-muted-foreground">{r.objective}</p>}{r.sourceFile === 'crm' && <Pill tone="turquoise">Nueva</Pill>}</div>,
              <div key="t" className="text-xs"><p>{r.channel}</p><p className="text-muted-foreground">{r.type}</p></div>,
              <span key="v" className="whitespace-nowrap text-xs">{formatDate(r.startDate)} → {formatDate(r.endDate, 'Sin fecha fin')}</span>,
              <span key="i" className="text-xs font-semibold">{formatCOP(Number(r.investment))}</span>,
              <span key="a" className="text-xs">{num(r.reach)} / {num(r.clicks)}</span>,
              <span key="q" className="text-xs">{num(r.quotationsAttributed)} / {num(r.salesAttributed)}</span>,
              <p key="m" className="max-w-xs text-xs text-muted-foreground">{r.measurementNote ?? '—'}</p>,
            ],
          }))}
        />
      )}
    </div>
  )
}
