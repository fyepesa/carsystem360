import { NextResponse } from 'next/server'
import { apiGuard } from '@/lib/authz'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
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

// Ventas = líneas de pedidos no cancelados ni devueltos, valor sin IVA. Costo = cantidad × costo guardado en la línea al vender
// (OrderItem.unitCost: costo promedio ponderado vigente al despachar); si una línea no lo tiene, se usa el costo
// promedio actual del producto. El inventario se valoriza a costo promedio, total y por bodega.
const VALID = `o.status::text NOT IN ('CANCELADO','DEVUELTO')`

export async function GET() {
  const g = await apiGuard('bi.view')
  if (!g.ok) return g.response

  try {
    const [monthly, categories, products, customers, campaigns, stock, orders, byWarehouse] = await Promise.all([
      prisma.$queryRawUnsafe<{ m: string; v: number; c: number; nocost: number }[]>(`
        SELECT to_char(o.date - interval '5 hours', 'YYYY-MM') AS m,
               coalesce(sum(oi."lineTotal"), 0)::float8 AS v,
               coalesce(sum(oi.quantity * coalesce(oi."unitCost", p.cost)), 0)::float8 AS c,
               (count(*) FILTER (WHERE coalesce(oi."unitCost", p.cost) IS NULL))::int AS nocost
        FROM "OrderItem" oi JOIN "Order" o ON o.id = oi."orderId" JOIN "Product" p ON p.id = oi."productId"
        WHERE ${VALID} GROUP BY 1 ORDER BY 1`),
      prisma.$queryRawUnsafe<{ cat: string; v: number }[]>(`
        SELECT pc.name AS cat, coalesce(sum(oi."lineTotal"), 0)::float8 AS v
        FROM "OrderItem" oi JOIN "Order" o ON o.id = oi."orderId" JOIN "Product" p ON p.id = oi."productId"
        JOIN "ProductCategory" pc ON pc.id = p."categoryId"
        WHERE ${VALID} GROUP BY 1`),
      prisma.$queryRawUnsafe<{ sku: string; name: string; v: number; c: number; u: number; hascost: boolean }[]>(`
        SELECT p.sku, p.name, coalesce(sum(oi."lineTotal"), 0)::float8 AS v,
               coalesce(sum(oi.quantity * coalesce(oi."unitCost", p.cost)), 0)::float8 AS c, coalesce(sum(oi.quantity), 0)::int AS u,
               bool_and(coalesce(oi."unitCost", p.cost) IS NOT NULL) AS hascost
        FROM "OrderItem" oi JOIN "Order" o ON o.id = oi."orderId" JOIN "Product" p ON p.id = oi."productId"
        WHERE ${VALID} GROUP BY 1, 2`),
      prisma.$queryRawUnsafe<{ name: string; v: number; n: number }[]>(`
        SELECT coalesce(c.name, 'Sin cliente registrado') AS name, coalesce(sum(oi."lineTotal"), 0)::float8 AS v,
               count(DISTINCT o.id)::int AS n
        FROM "OrderItem" oi JOIN "Order" o ON o.id = oi."orderId" LEFT JOIN "Customer" c ON c.id = o."customerId"
        WHERE ${VALID} GROUP BY 1`),
      prisma.campaign.findMany({
        select: { code: true, name: true, channel: true, investment: true, salesAttributed: true, salesValueAttributed: true, quotationsAttributed: true },
        orderBy: { code: 'asc' },
      }),
      prisma.product.findMany({
        where: { deletedAt: null, active: true },
        select: { sku: true, name: true, stockOnHand: true, stockReserved: true, minStock: true, cost: true, price: true },
        orderBy: { sku: 'asc' },
      }),
      prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "Order" o WHERE ${VALID}`),
      prisma.$queryRawUnsafe<{ name: string; u: number; v: number }[]>(`
        SELECT w.name, coalesce(sum(ws."onHand"), 0)::int AS u, coalesce(sum(ws."onHand" * coalesce(p.cost, 0)), 0)::float8 AS v
        FROM "Warehouse" w LEFT JOIN "WarehouseStock" ws ON ws."warehouseId" = w.id LEFT JOIN "Product" p ON p.id = ws."productId" AND p."deletedAt" IS NULL
        WHERE w.active GROUP BY w.id, w.name, w."isMain" ORDER BY w."isMain" DESC, w.name`).catch(() => [] as { name: string; u: number; v: number }[]),
    ])

    const sales = monthly.reduce((s, r) => s + num(r.v), 0)
    const cost = monthly.reduce((s, r) => s + num(r.c), 0)
    const noCostLines = monthly.reduce((s, r) => s + num(r.nocost), 0)
    const margin = sales - cost
    const ordersN = num(orders?.[0]?.n)
    const last = monthly.at(-1)
    const prev = monthly.at(-2)
    const vs = last && prev ? `${monthLabel(last.m)} vs ${monthLabel(prev.m)}` : 'sin periodo previo'
    const invCost = stock.reduce((s, p) => s + p.stockOnHand * num(p.cost), 0)
    const invPrice = stock.reduce((s, p) => s + p.stockOnHand * num(p.price), 0)

    const catRows = categories.map((r) => ({ categoria: r.cat, ventas: num(r.v) })).sort((a, b) => b.ventas - a.ventas)
    const prodRows = products
      .map((r) => ({
        producto: `${r.sku} · ${r.name}`,
        ventas: num(r.v),
        unidades: num(r.u),
        margen: r.hascost ? ratio(num(r.v) - num(r.c), num(r.v)) : 0,
      }))
      .sort((a, b) => b.ventas - a.ventas)
    const custRows = customers
      .map((r) => ({ cliente: r.name, ventas: num(r.v), pedidos: num(r.n) }))
      .sort((a, b) => b.ventas - a.ventas)
      .slice(0, 10)
    const campRows = campaigns.map((c) => {
      const inv = num(c.investment)
      const val = c.salesValueAttributed == null ? null : num(c.salesValueAttributed)
      return {
        campana: `${c.code} · ${c.name}`,
        canal: c.channel,
        inversion: inv,
        ventas: val ?? 0,
        pedidos: c.salesAttributed ?? 0,
        retorno: val == null ? 'No registrado' : inv > 0 ? `${(val / inv).toLocaleString('es-CO', { maximumFractionDigits: 1 })}x` : 'Sin inversión pagada',
      }
    })
    const stockRows = stock.map((p) => {
      const disp = p.stockOnHand - p.stockReserved
      const estado = disp <= 0 ? 'Agotado' : disp <= p.minStock ? 'Reponer' : 'Suficiente'
      return { sku: p.sku, producto: p.name, disponible: disp, minimo: p.minStock, valor_costo: p.stockOnHand * num(p.cost), estado }
    })
    const toReorder = stockRows.filter((r) => r.estado !== 'Suficiente').length
    const topCat = catRows?.[0]
    const topProd = prodRows?.[0]
    const lowMargin = [...prodRows].filter((p) => p.ventas > 0).sort((a, b) => a.margen - b.margen)?.[0]
    const topCust = custRows?.[0]
    const paid = campRows.filter((c) => c.inversion > 0)
    const paidInv = paid.reduce((s, c) => s + c.inversion, 0)
    const paidSales = paid.reduce((s, c) => s + c.ventas, 0)

    const data = {
      summary: [
        {
          title: `Se vendieron ${cop(sales)} sin IVA con un margen bruto estimado de ${pct(ratio(margin, sales))}.`,
          hero: last
            ? `${monthLabel(last.m)} cerró con ${cop(num(last.v))} en ventas y ${cop(num(last.v) - num(last.c))} de margen estimado.`
            : 'Aún no hay ventas registradas.',
          categories: topCat ? `${topCat.categoria} aporta ${pct(ratio(topCat.ventas, sales))} de las ventas (${cop(topCat.ventas)}).` : 'Sin ventas por categoría.',
          products: topProd
            ? `${topProd.producto} lidera con ${cop(topProd.ventas)}${lowMargin ? `; el menor margen es ${lowMargin.producto} (${pct(lowMargin.margen)})` : ''}.`
            : 'Sin ventas por producto.',
          customers: topCust ? `${topCust.cliente} es el principal cliente: ${cop(topCust.ventas)} en ${topCust.pedidos} pedidos.` : 'Sin ventas por cliente.',
          campaigns: paid.length
            ? `Las campañas pagadas invirtieron ${cop(paidInv)} y se les atribuyen ${cop(paidSales)} en ventas (atribución según archivo de campañas).`
            : 'No hay campañas con inversión registrada.',
          stock: `${toReorder} de ${stockRows.length} productos están en o por debajo del stock mínimo disponible (stock del sistema, sin ajustes por conteo). Inventario a costo promedio: ${cop(invCost)}${byWarehouse.length > 1 ? ` (${byWarehouse.map((w) => `${w.name} ${cop(num(w.v))}`).join(' · ')})` : ''}.`,
          nocost: noCostLines,
        },
      ],
      kpis: [
        {
          metric: 'ventas',
          label: 'Ventas sin IVA',
          value: sales,
          format: 'currency_compact',
          delta: prev ? ratio(num(last?.v) - num(prev.v), num(prev.v)) : 0,
          delta_label: vs,
          spark: monthly.map((r) => num(r.v)),
          good_when: 'up',
        },
        {
          metric: 'margen',
          label: 'Margen bruto estimado',
          value: ratio(margin, sales),
          format: 'percent',
          delta: last && prev ? ratio(num(last.v) - num(last.c), num(last.v)) - ratio(num(prev.v) - num(prev.c), num(prev.v)) : 0,
          delta_label: vs,
          spark: monthly.map((r) => ratio(num(r.v) - num(r.c), num(r.v))),
          good_when: 'up',
        },
        {
          metric: 'ticket',
          label: 'Ticket promedio por pedido',
          value: ratio(sales, ordersN),
          format: 'currency_compact',
          delta: 0,
          delta_label: `${ordersN} pedidos válidos`,
          spark: [],
          good_when: 'up',
        },
        {
          metric: 'inventario',
          label: 'Inventario a costo',
          value: invCost,
          format: 'currency_compact',
          delta: 0,
          delta_label: `${cop(invPrice)} a precio de venta`,
          spark: [],
          good_when: 'up',
        },
      ],
      monthly: monthly.map((r) => ({ mes: r.m, costo: num(r.c), margen: num(r.v) - num(r.c) })),
      categories: catRows,
      products: prodRows,
      customers: custRows,
      campaigns: campRows,
      stock: stockRows,
    }

    return NextResponse.json({ data_as_of: new Date().toISOString(), data })
  } catch (e) {
    console.error('Error al calcular inteligencia de negocios', e)
    return NextResponse.json({ error: 'No se pudieron calcular los indicadores.' }, { status: 500 })
  }
}
