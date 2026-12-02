// Carga los datos de la base y calcula los 9 indicadores (ver lib/kpi-rules.ts).
import { prisma } from '@/lib/db'
import { KPI_DEFS, WON, computeKpis, reminderVersion, type KpiInput, type KpiValue } from '@/lib/kpi-rules'

export const KPI_META_PREFIX = 'kpi.meta.'

export async function kpiMetas(): Promise<Record<string, number>> {
  const rows = await prisma.systemSetting.findMany({ where: { key: { startsWith: KPI_META_PREFIX } }, select: { key: true, value: true } })
  const out: Record<string, number> = {}
  for (const r of rows) {
    const n = Number(r.value.replace(',', '.'))
    if (Number.isFinite(n)) out[r.key.slice(KPI_META_PREFIX.length)] = n
  }
  return out
}

export async function loadKpiInput(): Promise<KpiInput> {
  const [quotes, advisor, orders, reminders, campaigns, attributions] = await Promise.all([
    prisma.quotation.findMany({
      where: { deletedAt: null },
      select: { isHistorical: true, sourceFile: true, channel: true, status: true, responseHours: true, customer: { select: { type: true } } },
    }),
    prisma.interaction.findMany({
      where: { sourceFile: 'publico', quotationId: null, reason: 'Solicitud de cotización' },
      select: { status: true, firstResponseMinutes: true },
    }),
    prisma.order.findMany({
      where: { isHistorical: false, status: { notIn: ['CANCELADO', 'DEVUELTO'] } },
      select: { items: { select: { productId: true } } },
    }),
    prisma.followUpTask.findMany({
      where: { title: { startsWith: 'Recordatorio', mode: 'insensitive' }, quotationId: { not: null } },
      select: { description: true, quotation: { select: { status: true } } },
    }),
    prisma.campaign.findMany({ select: { id: true, code: true, investment: true, salesValueAttributed: true }, orderBy: { code: 'asc' } }),
    prisma.campaignAttribution.findMany({
      select: {
        campaignId: true,
        order: { select: { id: true, isHistorical: true, status: true, subtotal: true } },
        quotation: { select: { order: { select: { id: true, isHistorical: true, status: true, subtotal: true } } } },
      },
    }),
  ])

  // Ventas nuevas por campaña: pedidos del MVP atribuidos directamente o por la cotización de origen (sin duplicar).
  const newSales = new Map<string, number>()
  const seen = new Set<string>()
  for (const a of attributions) {
    for (const o of [a.order, a.quotation?.order]) {
      if (!o || o.isHistorical || ['CANCELADO', 'DEVUELTO'].includes(o.status) || seen.has(`${a.campaignId}:${o.id}`)) continue
      seen.add(`${a.campaignId}:${o.id}`)
      newSales.set(a.campaignId, (newSales.get(a.campaignId) ?? 0) + Number(o.subtotal))
    }
  }

  return {
    quotes: quotes.map((q) => ({
      historical: q.isHistorical, auto: q.sourceFile === 'auto', channel: q.channel, status: q.status,
      responseHours: q.responseHours === null ? null : Number(q.responseHours), customerType: q.customer?.type ?? null,
    })),
    advisorResponseHours: advisor.filter((i) => i.status === 'CERRADA' && i.firstResponseMinutes !== null).map((i) => i.firstResponseMinutes! / 60),
    advisorRequests: advisor.length,
    orderDistinctProducts: orders.map((o) => new Set(o.items.map((i) => i.productId)).size),
    reminders: reminders.map((r) => ({ version: reminderVersion(r.description), converted: WON.has(r.quotation?.status ?? '') })),
    campaigns: campaigns.map((c) => ({
      code: c.code, investment: Number(c.investment), baselineSales: Number(c.salesValueAttributed ?? 0), newSales: newSales.get(c.id) ?? 0,
    })),
  }
}

export async function getKpis(): Promise<KpiValue[]> {
  const [input, metas] = await Promise.all([loadKpiInput(), kpiMetas()])
  return computeKpis(input, metas)
}

export const KPI_IDS = KPI_DEFS.map((d) => d.id)
