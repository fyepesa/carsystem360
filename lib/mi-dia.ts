// «Mi día»: lo que cada persona tiene pendiente, según sus permisos y su alcance de datos.
// Cada tarea exige el permiso de EJECUTAR la acción, no solo de verla: así cada rol ve únicamente lo que puede resolver.
import type { Prisma } from '@prisma/client'
import type { CurrentUser } from '@/lib/authz'
import { basePrisma } from '@/lib/plataforma/tenancy'
import { prisma } from '@/lib/db'
import { currentMonth, monthName } from '@/lib/meses'
import { teamGoals } from '@/lib/metas'
import { can } from '@/lib/rbac'
import { APPROVALS_HREF, OPEN_DIFFERENCE_WHERE } from '@/lib/aprobaciones'
import { formatCOP, formatDate } from '@/lib/format'
import { colombiaDayRange, colombiaToday } from '@/lib/logistics'
import { loadCampaigns } from '@/lib/marketing'
import { loadReorderProducts } from '@/lib/reorden'
import { reorderLine } from '@/lib/reorden-rules'
import { ABIERTAS } from '@/lib/privacidad-rules'
import { MANUAL_TASK_WHERE, ORDER_FILTERS, QUOTE_FILTERS } from '@/lib/filtros'
import { orderScope, quoteScope, requestScope, interactionScope } from '@/lib/scope'

export type MyDayTone = 'red' | 'orange' | 'electric'
export interface MyDayTask {
  key: string
  title: string
  /** Qué hacer, en una frase. */
  hint: string
  href: string
  tone: MyDayTone
  count: number
  items: { id: string; label: string; detail: string }[]
}

const TOP = 3
const DAY = 86_400_000
const RANK: Record<MyDayTone, number> = { red: 0, orange: 1, electric: 2 }

/** Primero lo urgente; dentro de cada nivel, el orden en que se definieron. Lo que está en cero va al final. */
export function sortTasks(tasks: MyDayTask[]): MyDayTask[] {
  return [...tasks].sort((a, b) => Number(b.count > 0) - Number(a.count > 0) || RANK[a.tone] - RANK[b.tone])
}

export async function buildMyDay(user: CurrentUser, now = new Date()): Promise<MyDayTask[]> {
  const jobs: Promise<MyDayTask>[] = []
  const today = colombiaDayRange(colombiaToday())

  // ───────────── Cotizaciones ─────────────
  const quoteTask = (key: string, title: string, hint: string, tone: MyDayTone, filter: keyof typeof QUOTE_FILTERS, href = `/admin/cotizaciones?filtro=${filter}`) => {
    const where: Prisma.QuotationWhereInput = { AND: [quoteScope(user), QUOTE_FILTERS[filter].where(now)] }
    return Promise.all([
      prisma.quotation.count({ where }),
      prisma.quotation.findMany({ where, orderBy: { validUntil: 'asc' }, take: TOP, select: { id: true, number: true, total: true, validUntil: true, customer: { select: { name: true } } } }),
    ]).then(([count, rows]): MyDayTask => ({
      key, title, hint, tone, count, href,
      items: rows.map((q) => ({ id: q.id, label: `${q.number} · ${q.customer?.name ?? 'Mostrador'}`, detail: `${formatCOP(Number(q.total))}${q.validUntil ? ` · vence ${formatDate(q.validUntil)}` : ''}` })),
    }))
  }
  if (can(user, 'quotes.convert')) jobs.push(quoteTask('quotes_accepted', 'Cotizaciones aceptadas sin pedido', 'Conviértalas en pedido para reservar el stock.', 'red', 'aceptadas'))
  if (can(user, 'quotes.edit')) {
    jobs.push(quoteTask('quotes_expired', 'Cotizaciones abiertas ya vencidas', 'Ciérrelas como ganadas o perdidas, o cotice de nuevo.', 'red', 'vencidas'))
    jobs.push(quoteTask('quotes_due', 'Cotizaciones que vencen en 3 días', 'Llame al cliente antes de que pierdan vigencia.', 'orange', 'por_vencer'))
  }

  if (can(user, 'quotes.approve_discount')) jobs.push(quoteTask('discounts', 'Descuentos por aprobar', 'El asesor espera su respuesta para cerrar la venta.', 'red', 'descuentos', APPROVALS_HREF))

  // ───────────── Seguimientos a su cargo ─────────────
  if (can(user, 'crm.edit')) {
    const where: Prisma.FollowUpTaskWhereInput = { ...MANUAL_TASK_WHERE, assignedToId: user.id, status: 'PENDIENTE', dueDate: { lt: today.to } }
    jobs.push(Promise.all([
      prisma.followUpTask.count({ where }),
      prisma.followUpTask.count({ where: { ...where, dueDate: { lt: today.from } } }),
      prisma.followUpTask.findMany({ where, orderBy: { dueDate: 'asc' }, take: TOP, select: { id: true, title: true, dueDate: true, customer: { select: { name: true } } } }),
    ]).then(([count, late, rows]): MyDayTask => ({
      key: 'followups', title: late ? `Seguimientos para hoy (${late} de días anteriores)` : 'Seguimientos para hoy', hint: 'Contacte al cliente y registre el resultado.', tone: late ? 'red' : 'orange', count, href: '/admin/clientes?vista=agenda',
      items: rows.map((t) => ({ id: t.id, label: t.title, detail: `${t.customer?.name ?? 'Mostrador'} · ${formatDate(t.dueDate)}` })),
    })))
  }

  // ───────────── Atención y PQR ─────────────
  if (can(user, 'comms.manage')) {
    const where: Prisma.InteractionWhereInput = { AND: [interactionScope(user), { status: 'ABIERTA' }] }
    jobs.push(Promise.all([
      prisma.interaction.count({ where }),
      prisma.interaction.findMany({ where, orderBy: { occurredAt: 'asc' }, take: TOP, select: { id: true, code: true, occurredAt: true, channel: true, customer: { select: { name: true } } } }),
    ]).then(([count, rows]): MyDayTask => ({
      key: 'inbox', title: 'Clientes esperando respuesta', hint: 'Responda primero las más antiguas.', tone: 'red', count, href: '/admin/atencion',
      items: rows.map((i) => ({ id: i.id, label: `${i.code} · ${i.customer?.name ?? 'Contacto no identificado'}`, detail: `${i.channel} · desde ${formatDate(i.occurredAt)}` })),
    })))
  }
  if (can(user, 'pqr.manage')) {
    const where: Prisma.CustomerRequestWhereInput = { AND: [requestScope(user), { status: 'ABIERTA' }] }
    jobs.push(Promise.all([
      prisma.customerRequest.count({ where }),
      prisma.customerRequest.count({ where: { AND: [where, { dueDate: { lt: now } }] } }),
      prisma.customerRequest.findMany({ where, orderBy: { dueDate: 'asc' }, take: TOP, select: { id: true, code: true, type: true, dueDate: true, customer: { select: { name: true } } } }),
    ]).then(([count, overdue, rows]): MyDayTask => ({
      key: 'pqr', title: overdue ? `PQR abiertas (${overdue} fuera de plazo)` : 'PQR abiertas', hint: 'El plazo de respuesta es de 15 días.', tone: overdue ? 'red' : 'orange', count, href: '/admin/pqr',
      items: rows.map((r) => ({ id: r.id, label: `${r.code} · ${r.type} · ${r.customer?.name ?? 'Sin cliente'}`, detail: `Límite ${formatDate(r.dueDate)}` })),
    })))
    jobs.push(prisma.habeasRequest.count({ where: { status: { in: ABIERTAS } } }).then((count): MyDayTask => ({
      key: 'habeas', title: 'Solicitudes de datos personales', hint: 'Tienen plazo legal de respuesta (Ley 1581).', tone: 'orange', count, href: '/admin/pqr?vista=habeas', items: [],
    })))
  }

  // ───────────── Pedidos y cartera ─────────────
  const orderTask = (key: string, title: string, hint: string, tone: MyDayTone, filter: keyof typeof ORDER_FILTERS, href = `/admin/pedidos?filtro=${filter}`, money = false) => {
    const where: Prisma.OrderWhereInput = { AND: [orderScope(user), ORDER_FILTERS[filter].where] }
    return Promise.all([
      prisma.order.count({ where }),
      prisma.order.findMany({ where, orderBy: { date: 'asc' }, take: TOP, select: { id: true, number: true, date: true, total: true, paidAmount: true, customer: { select: { name: true } }, items: { select: { quantity: true } } } }),
    ]).then(([count, rows]): MyDayTask => ({
      key, title, hint, tone, count, href,
      items: rows.map((o) => ({
        id: o.id, label: `${o.number} · ${o.customer?.name ?? 'Mostrador'}`,
        detail: money ? `Saldo ${formatCOP(Number(o.total) - Number(o.paidAmount))} · ${formatDate(o.date)}` : `${o.items.reduce((s, i) => s + i.quantity, 0)} unidad(es) · ${formatDate(o.date)}`,
      })),
    }))
  }
  if (can(user, 'orders.prepare')) jobs.push(orderTask('dispatch', 'Pedidos por preparar y despachar', 'El stock ya está reservado; despache primero los más antiguos.', 'red', 'por_despachar'))
  if (can(user, 'payments.register') || can(user, 'credit.manage')) jobs.push(orderTask('payments', 'Pedidos con saldo por cobrar', can(user, 'payments.register') ? 'Registre los pagos recibidos o contacte al cliente.' : 'Haga seguimiento a los saldos más antiguos.', 'orange', 'por_cobrar', undefined, true))

  // ───────────── Entregas ─────────────
  if (can(user, 'logistics.manage')) {
    jobs.push(orderTask('to_schedule', 'Despachados sin entrega programada', 'Prográmelos en el mapa para que salgan en ruta.', 'red', 'sin_entrega', '/admin/logistica?vista=mapa'))
    const deliveryTask = (key: string, title: string, hint: string, tone: MyDayTone, where: Prisma.DeliveryWhereInput, href: (first?: { scheduledFor: Date }) => string) =>
      Promise.all([
        prisma.delivery.count({ where }),
        prisma.delivery.findMany({ where, orderBy: [{ scheduledFor: 'asc' }, { stopOrder: 'asc' }], take: TOP, select: { id: true, scheduledFor: true, neighborhood: true, city: true, incident: true, order: { select: { number: true, customer: { select: { name: true } } } } } }),
      ]).then(([count, rows]): MyDayTask => ({
        key, title, hint, tone, count, href: href(rows[0]),
        items: rows.map((d) => ({ id: d.id, label: `${d.order.number} · ${d.order.customer?.name ?? 'Venta directa'}`, detail: d.incident ?? ([d.neighborhood, d.city].filter(Boolean).join(', ') || formatDate(d.scheduledFor)) })),
      }))
    const day = (d?: { scheduledFor: Date }) => (d ? `/admin/logistica?vista=mapa&fecha=${colombiaDay(d.scheduledFor)}` : '/admin/logistica?vista=mapa')
    jobs.push(deliveryTask('deliveries_late', 'Entregas atrasadas sin cerrar', 'Confirme si se entregaron o regístrelas como fallidas.', 'red', { status: { in: ['PROGRAMADA', 'EN_RUTA'] }, scheduledFor: { lt: today.from } }, day))
    jobs.push(deliveryTask('deliveries_today', 'Entregas de hoy', 'Optimice la ruta y confirme cada entrega.', 'electric', { status: { in: ['PROGRAMADA', 'EN_RUTA'] }, scheduledFor: { gte: today.from, lt: today.to } }, day))
    jobs.push(orderTask('deliveries_failed', 'Entregas fallidas por reprogramar', 'Acuerde con el cliente una nueva fecha.', 'red', 'entrega_fallida', '/admin/logistica?vista=mapa'))
  }

  // ───────────── Inventario y compras ─────────────
  if (can(user, 'inventory.count') || can(user, 'inventory.adjust_approve')) {
    const where = OPEN_DIFFERENCE_WHERE
    jobs.push(Promise.all([
      prisma.inventoryCountLine.count({ where }),
      prisma.inventoryCountLine.findMany({ where, orderBy: { difference: 'asc' }, take: TOP, select: { id: true, difference: true, product: { select: { sku: true, name: true } } } }),
    ]).then(([count, rows]): MyDayTask => ({
      key: 'count', title: 'Diferencias de inventario sin resolver', tone: 'orange', count, href: can(user, 'inventory.adjust_approve') ? APPROVALS_HREF : '/admin/inventario?vista=conteos',
      hint: can(user, 'inventory.adjust_approve') ? 'Autorice el ajuste o pida justificación.' : 'Investigue la causa y documente el resultado.',
      items: rows.map((l) => ({ id: l.id, label: `${l.product.sku} · ${l.product.name}`, detail: `Diferencia ${l.difference}` })),
    })))
  }
  if (can(user, 'purchasing.view') && can(user, 'inventory.move')) {
    const where: Prisma.PurchaseOrderWhereInput = { status: { in: ['BORRADOR', 'ENVIADA'] } }
    jobs.push(Promise.all([
      prisma.purchaseOrder.count({ where }),
      prisma.purchaseOrder.findMany({ where, orderBy: { createdAt: 'asc' }, take: TOP, select: { id: true, number: true, createdAt: true, supplier: { select: { name: true } } } }),
    ]).then(([count, rows]): MyDayTask => ({
      key: 'purchases', title: 'Compras por recibir', hint: 'Al llegar la mercancía, regístrela para que sume al stock.', tone: 'electric', count, href: '/admin/compras',
      items: rows.map((p) => ({ id: p.id, label: `${p.number} · ${p.supplier.name}`, detail: `Creada ${formatDate(p.createdAt)}` })),
    })))
  }
  if (can(user, 'purchasing.view')) {
    jobs.push(loadReorderProducts().then((list): MyDayTask => {
      const lines = list.map(reorderLine).filter((l) => l !== null)
      return {
        key: 'reorder', title: 'Productos por reponer', hint: can(user, 'purchasing.manage') ? 'Genere la orden de compra sugerida.' : 'Revise la compra sugerida por proveedor.', tone: 'orange', count: lines.length, href: '/admin/compras?vista=reorden',
        items: lines.slice(0, TOP).map((l) => ({ id: l.sku, label: `${l.sku} · ${l.name}`, detail: `Disponible ${l.available} · sugerido ${l.suggested}` })),
      }
    }))
  }

  // ───────────── Marketing ─────────────
  if (can(user, 'marketing.manage')) {
    jobs.push(loadCampaigns().then(({ metrics, umbral }): MyDayTask => {
      const low = metrics.filter((c) => c.bajoUmbral).sort((a, b) => (a.roas ?? 0) - (b.roas ?? 0))
      return {
        key: 'roas', title: `Campañas con ROAS menor a ${umbral.toLocaleString('es-CO')}`, hint: 'Revise la inversión, el mensaje o el público.', tone: 'orange', count: low.length, href: '/admin/marketing',
        items: low.slice(0, TOP).map((c) => ({ id: c.code, label: `${c.code} · ${c.name}`, detail: `ROAS ${(c.roas ?? 0).toLocaleString('es-CO', { maximumFractionDigits: 2 })} · inversión ${formatCOP(c.investment)}` })),
      }
    }))
    const where: Prisma.CampaignWhereInput = { endDate: { gte: now, lt: new Date(now.getTime() + 7 * DAY) } }
    jobs.push(Promise.all([
      prisma.campaign.count({ where }),
      prisma.campaign.findMany({ where, orderBy: { endDate: 'asc' }, take: TOP, select: { id: true, code: true, name: true, endDate: true } }),
    ]).then(([count, rows]): MyDayTask => ({
      key: 'campaigns_ending', title: 'Campañas que terminan en 7 días', hint: 'Decida si las renueva o prepara la siguiente.', tone: 'electric', count, href: '/admin/marketing',
      items: rows.map((c) => ({ id: c.id, label: `${c.code} · ${c.name}`, detail: `Termina ${formatDate(c.endDate)}` })),
    })))
  }

  // ───────────── Metas y publicaciones ─────────────
  if (can(user, 'kpi.goals')) {
    const month = currentMonth()
    jobs.push(teamGoals(month).then(({ rows }): MyDayTask => {
      const missing = rows.filter((r) => r.active && !r.goal)
      return {
        key: 'goals', title: 'Asesores sin meta este mes', hint: `Fije la meta de ventas de ${monthName(month)}.`, tone: 'electric', count: missing.length, href: '/admin/bi?vista=metas',
        items: missing.slice(0, TOP).map((r) => ({ id: r.code, label: r.name, detail: `Ventas del mes ${formatCOP(r.sales)}` })),
      }
    }))
  }
  if (can(user, 'marketing.manage')) {
    const postTask = (key: string, title: string, hint: string, tone: MyDayTone, where: Prisma.PublicationWhereInput) =>
      Promise.all([
        prisma.publication.count({ where }),
        prisma.publication.findMany({ where, orderBy: { date: 'asc' }, take: TOP, select: { id: true, date: true, network: true, format: true, topic: true } }),
      ]).then(([count, rows]): MyDayTask => ({
        key, title, hint, tone, count, href: `/admin/marketing?vista=publicaciones${rows[0] ? `&mes=${colombiaDay(rows[0].date).slice(0, 7)}` : ''}`,
        items: rows.map((p) => ({ id: p.id, label: p.topic, detail: `${p.network} · ${p.format} · ${formatDate(p.date)}` })),
      }))
    jobs.push(postTask('posts_week', 'Publicaciones de los próximos 7 días', 'Revise el texto y la pieza antes de la fecha.', 'electric', { date: { gte: today.from, lt: new Date(today.from.getTime() + 7 * DAY) } }))
    jobs.push(postTask('posts_results', 'Publicaciones sin resultados', 'Registre el alcance y las interacciones que muestra la red.', 'orange', { date: { gte: new Date(today.from.getTime() - 30 * DAY), lt: today.from }, reach: null }))
  }

  // ───────────── Administración ─────────────
  if (user.isPlatformAdmin) {
    jobs.push(basePrisma.company.findMany({ where: { status: 'PENDIENTE' }, orderBy: { createdAt: 'asc' }, select: { id: true, code: true, legalName: true, createdAt: true } }).then((rows): MyDayTask => ({
      key: 'companies', title: 'Empresas por aprobar', hint: 'Revise los documentos y apruebe o pida corrección.', tone: 'red', count: rows.length, href: '/admin/usuarios?vista=empresas',
      items: rows.slice(0, TOP).map((c) => ({ id: c.id, label: `${c.code} · ${c.legalName}`, detail: `Desde ${formatDate(c.createdAt)}` })),
    })))
  }

  // Si una consulta falla, las demás tareas se siguen mostrando.
  const settled = await Promise.allSettled(jobs)
  for (const s of settled) if (s.status === 'rejected') console.error('Mi día: no se pudo calcular una tarea', s.reason)
  return sortTasks(settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : [])))
}

const colombiaDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(d)
