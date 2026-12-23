// Cálculo compartido: lo usan la página (primera carga, en el servidor) y la API (actualización periódica).
import type { DashboardPayload } from '@/components/viz/dashboard'
import { Prisma } from '@prisma/client'
import type { CurrentUser } from '@/lib/authz'
import { can } from '@/lib/rbac'
import { prisma } from '@/lib/db'
import { requestScope } from '@/lib/scope'

const WON = Prisma.sql`q.status::text IN ('ACEPTADA','CONVERTIDA')`
const LOST = Prisma.sql`q.status::text IN ('RECHAZADA','VENCIDA')`
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const COUNT_STATUS: Record<string, string> = {
  SIN_DIFERENCIA: 'Sin diferencia',
  PENDIENTE_INVESTIGACION: 'Pendiente de investigación',
  EN_INVESTIGACION: 'En investigación',
  JUSTIFICADA: 'Justificada',
  AJUSTE_AUTORIZADO: 'Ajuste autorizado',
}

const monthLabel = (ym?: string) => MONTHS[Number((ym ?? '').slice(5, 7)) - 1] ?? ym ?? ''
const ratio = (a: number, b: number) => (b > 0 ? a / b : 0)
const num = (v: unknown) => {
  const n = Number(v ?? 0)
  return Number.isFinite(n) ? n : 0
}

function cop(n: number): string {
  if (Math.abs(n) >= 1_000_000) return `$${(n / 1_000_000).toLocaleString('es-CO', { maximumFractionDigits: 1 })} M`
  return `$${Math.round(n).toLocaleString('es-CO')}`
}
const pct = (n: number) => `${(n * 100).toLocaleString('es-CO', { maximumFractionDigits: 1 })} %`

/** Qué bloques del tablero puede ver la persona: ventas quien cotiza o analiza el negocio; inventario quien lo consulta. */
export function dashboardScope(user: { permissions: readonly string[] }) {
  return { commercial: can(user, 'quotes.view') || can(user, 'bi.view'), inventory: can(user, 'inventory.view'), pqr: can(user, 'pqr.view') }
}

export async function dashboardPayload(user: CurrentUser): Promise<DashboardPayload> {
  const see = dashboardScope(user)
  if (!see.commercial && !see.inventory) return { data_as_of: new Date().toISOString(), data: {} }

  // Alcance: quién no tiene visión global de cotizaciones ve solo lo suyo (asesor por código de colaborador).
  const global = can(user, 'quotes.view_all') || user.role !== 'ASESOR'
  const code = global ? null : user.employeeCode ?? '__sin_codigo__'
  const qScope = code ? Prisma.sql`AND q."advisorCode" = ${code}` : Prisma.empty
  const iScope = code ? Prisma.sql`AND i."advisorCode" = ${code}` : Prisma.empty

  const [qMonthly, oMonthly, weekly, loss, channels, advisors, response, interactions, inventory, pqrOpen, employees] =
    await Promise.all([
      !see.commercial ? [] : prisma.$queryRaw<{ m: string; total: number; won: number }[]>`
        SELECT to_char(q.date - interval '5 hours', 'YYYY-MM') AS m, count(*)::int AS total,
               (count(*) FILTER (WHERE ${WON}))::int AS won
        FROM "Quotation" q WHERE q."deletedAt" IS NULL ${qScope} GROUP BY 1 ORDER BY 1`,
      !see.commercial ? [] : prisma.$queryRaw<{ m: string; n: number; v: number }[]>`
        SELECT to_char(o.date - interval '5 hours', 'YYYY-MM') AS m, count(*)::int AS n, coalesce(sum(o.total), 0)::float8 AS v
        FROM "Order" o LEFT JOIN "Quotation" q ON q.id = o."quotationId"
        WHERE o.status::text NOT IN ('CANCELADO','DEVUELTO') ${qScope} GROUP BY 1 ORDER BY 1`,
      !see.commercial ? [] : prisma.$queryRaw<{ w: string; won: number; lost: number }[]>`
        SELECT to_char(date_trunc('week', q.date - interval '5 hours'), 'YYYY-MM-DD') AS w,
               coalesce(sum(q.total) FILTER (WHERE ${WON}), 0)::float8 AS won,
               coalesce(sum(q.total) FILTER (WHERE ${LOST}), 0)::float8 AS lost
        FROM "Quotation" q WHERE q."deletedAt" IS NULL ${qScope} GROUP BY 1 ORDER BY 1`,
      !see.commercial ? [] : prisma.$queryRaw<{ r: string; n: number; v: number }[]>`
        SELECT coalesce(nullif(trim(q."lossReason"), ''), 'No registrado') AS r, count(*)::int AS n, coalesce(sum(q.total), 0)::float8 AS v
        FROM "Quotation" q WHERE ${LOST} AND q."deletedAt" IS NULL ${qScope} GROUP BY 1`,
      !see.commercial ? [] : prisma.$queryRaw<{ c: string; n: number; won: number }[]>`
        SELECT coalesce(nullif(trim(q.channel), ''), 'No registrado') AS c, count(*)::int AS n, (count(*) FILTER (WHERE ${WON}))::int AS won
        FROM "Quotation" q WHERE q."deletedAt" IS NULL ${qScope} GROUP BY 1`,
      !see.commercial ? [] : prisma.$queryRaw<{ a: string | null; n: number; v: number }[]>`
        SELECT q."advisorCode" AS a, count(o.id)::int AS n, coalesce(sum(o.total), 0)::float8 AS v
        FROM "Order" o LEFT JOIN "Quotation" q ON q.id = o."quotationId"
        WHERE o.status::text NOT IN ('CANCELADO','DEVUELTO') ${qScope} GROUP BY 1`,
      !see.commercial ? [] : prisma.$queryRaw<{ c: string; m: number; n: number }[]>`
        SELECT coalesce(nullif(trim(i.channel), ''), 'No registrado') AS c, round(avg(i."firstResponseMinutes"))::int AS m, count(*)::int AS n
        FROM "Interaction" i WHERE i."firstResponseMinutes" IS NOT NULL ${iScope} GROUP BY 1`,
      !see.commercial ? [] : prisma.$queryRaw<{ total: number; anon: number }[]>`
        SELECT count(*)::int AS total, (count(*) FILTER (WHERE i."customerId" IS NULL))::int AS anon
        FROM "Interaction" i WHERE true ${iScope}`,
      !see.inventory ? [] : prisma.$queryRaw<{ sku: string; name: string; s: number; f: number; d: number; st: string }[]>`
        SELECT p.sku, p.name, l."systemQty"::int AS s, l."physicalQty"::int AS f, l.difference::int AS d, l.status::text AS st
        FROM "InventoryCountLine" l JOIN "Product" p ON p.id = l."productId"
        WHERE l."countId" = (SELECT id FROM "InventoryCount" ORDER BY "countDate" DESC NULLS LAST, "createdAt" DESC LIMIT 1)
        ORDER BY l.difference ASC`,
      !see.pqr ? null : prisma.customerRequest.count({ where: { AND: [requestScope(user), { status: { notIn: ['CERRADA', 'CERRADO', 'RESUELTA'] } }] } }),
      !see.commercial ? [] : prisma.employee.findMany({ select: { code: true, label: true } }),
    ])

  const empLabel = new Map((employees ?? []).map((e) => [e.code, e.label ?? e.code]))
  const totalQ = qMonthly.reduce((s, r) => s + num(r.total), 0)
  const wonQ = qMonthly.reduce((s, r) => s + num(r.won), 0)
  const sales = oMonthly.reduce((s, r) => s + num(r.v), 0)
  const ordersN = oMonthly.reduce((s, r) => s + num(r.n), 0)
  const lastQ = qMonthly.at(-1)
  const prevQ = qMonthly.at(-2)
  const lastO = oMonthly.at(-1)
  const prevO = oMonthly.at(-2)
  const vsLabel = lastO && prevO ? `${monthLabel(lastO.m)} vs ${monthLabel(prevO.m)}` : 'sin periodo previo'
  const lostValue = weekly.reduce((s, r) => s + num(r.lost), 0)
  const wonValue = weekly.reduce((s, r) => s + num(r.won), 0)
  const sysUnits = inventory.reduce((s, r) => s + num(r.s), 0)
  const physUnits = inventory.reduce((s, r) => s + num(r.f), 0)
  const netDiff = physUnits - sysUnits
  const pendingSkus = inventory.filter((r) => r.st === 'PENDIENTE_INVESTIGACION').length
  const inter = interactions?.[0] ?? { total: 0, anon: 0 }

  const lossRows = [...loss].sort((a, b) => num(b.n) - num(a.n))
  const chRows = [...channels].sort((a, b) => num(b.n) - num(a.n))
  const advRows = [...advisors]
    .map((r) => ({ asesor: r.a ? empLabel.get(r.a) ?? r.a : 'Sin asesor asignado', ventas: num(r.v), pedidos: num(r.n) }))
    .sort((a, b) => b.ventas - a.ventas)
  const respRows = [...response].map((r) => ({ canal: r.c, minutos: num(r.m), interacciones: num(r.n) })).sort((a, b) => b.minutos - a.minutos)
  const topCh = chRows?.[0]
  const topLoss = lossRows?.[0]
  const slowest = respRows?.[0]
  const fastest = respRows.at(-1)
  const topAdv = advRows?.[0]

  const data = {
    summary: [
      {
        scope: global ? 'global' : 'asesor',
        title: !see.commercial ? `El último conteo encontró ${physUnits} unidades frente a ${sysUnits} en sistema.` : `Se cerró el ${pct(ratio(wonQ, totalQ))} de ${totalQ} cotizaciones y se vendieron ${cop(sales)}; se dejaron de vender ${cop(lostValue)}.`,
        hero: `El valor perdido (${cop(lostValue)}) supera al ganado (${cop(wonValue)}): cada semana se escapa más de lo que se cierra.`,
        funnel: `De ${inter.total} interacciones, ${inter.anon} no tienen cliente identificado; solo ${ordersN} terminaron en pedido.`,
        loss: topLoss ? `“${topLoss.r}” es el primer motivo de pérdida (${topLoss.n} de ${lossRows.reduce((s, r) => s + num(r.n), 0)} cotizaciones perdidas).` : 'No hay cotizaciones perdidas en el periodo.',
        channels: topCh ? `${topCh.c} concentra ${pct(ratio(num(topCh.n), totalQ))} de las cotizaciones (${topCh.n} de ${totalQ}).` : 'Sin cotizaciones registradas.',
        advisors: topAdv ? `${topAdv.asesor} lidera con ${cop(topAdv.ventas)} en ${topAdv.pedidos} pedidos.` : 'Sin ventas registradas.',
        response: slowest && fastest ? `${slowest.canal} tarda en promedio ${slowest.minutos} min en la primera respuesta; ${fastest.canal}, ${fastest.minutos} min.` : 'Sin tiempos de respuesta registrados.',
        inventory: `El conteo físico encontró ${physUnits} unidades frente a ${sysUnits} en sistema (${netDiff}); ${pendingSkus} SKU siguen pendientes de investigación, sin ajuste automático.`,
        commercial: Number(see.commercial),
        inventoryVisible: Number(see.inventory),
        ...(pqrOpen === null ? {} : { pqr: pqrOpen }),
      },
    ],
    kpis: [
      {
        metric: 'ventas',
        label: 'Ventas (pedidos)',
        value: sales,
        format: 'currency_compact',
        delta: prevO ? ratio(num(lastO?.v) - num(prevO.v), num(prevO.v)) : 0,
        delta_label: vsLabel,
        spark: oMonthly.map((r) => num(r.v)),
        good_when: 'up',
      },
      {
        metric: 'cierre',
        label: 'Tasa de cierre',
        value: ratio(wonQ, totalQ),
        format: 'percent',
        delta: lastQ && prevQ ? ratio(num(lastQ.won), num(lastQ.total)) - ratio(num(prevQ.won), num(prevQ.total)) : 0,
        delta_label: lastQ && prevQ ? `${monthLabel(lastQ.m)} vs ${monthLabel(prevQ.m)}` : 'sin periodo previo',
        spark: qMonthly.map((r) => ratio(num(r.won), num(r.total))),
        good_when: 'up',
      },
      {
        metric: 'cotizaciones',
        label: 'Cotizaciones',
        value: totalQ,
        format: 'integer',
        delta: lastQ && prevQ ? ratio(num(lastQ.total) - num(prevQ.total), num(prevQ.total)) : 0,
        delta_label: lastQ && prevQ ? `${monthLabel(lastQ.m)} vs ${monthLabel(prevQ.m)}` : 'sin periodo previo',
        spark: qMonthly.map((r) => num(r.total)),
        good_when: 'up',
      },
      {
        metric: 'inventario',
        label: 'Diferencia de inventario (unid.)',
        value: netDiff,
        format: 'integer',
        delta: ratio(netDiff, sysUnits),
        delta_label: `del stock en sistema · ${pendingSkus} SKU por investigar`,
        spark: inventory.map((r) => num(r.d)),
        good_when: 'up',
      },
    ].filter((k) => (k.metric === 'inventario' ? see.inventory : see.commercial)),
    weekly: weekly.map((r) => ({ semana: r.w, ganado: num(r.won), perdido: num(r.lost) })),
    funnel: !see.commercial ? [] : [
      { etapa: 'Interacciones', valor: num(inter.total) },
      { etapa: 'Cotizaciones', valor: totalQ },
      { etapa: 'Ganadas', valor: wonQ },
      { etapa: 'Pedidos', valor: ordersN },
    ],
    loss: lossRows.map((r) => ({ motivo: r.r, cotizaciones: num(r.n) })),
    channels: chRows.map((r) => ({ canal: r.c, cotizaciones: num(r.n) })),
    advisors: advRows,
    response: respRows,
    inventory: inventory.map((r) => ({
      sku: r.sku,
      producto: r.name,
      sistema: num(r.s),
      fisico: num(r.f),
      diferencia: num(r.d),
      estado: COUNT_STATUS?.[r.st] ?? r.st,
    })),
  }

  return { data_as_of: new Date().toISOString(), data } satisfies DashboardPayload
}
