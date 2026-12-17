// Datos del frente de negocio (fase 5): campañas, cartera RFM, oferta y recordatorios A/B.
// Las reglas puras están en lib/marketing-rules.ts; aquí se leen la base y la configuración.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { prisma } from '@/lib/db'
import { getSetting } from '@/lib/settings'
import { EMAIL_PROVIDERS, deliverEmail, internalRecipients } from '@/lib/email'
import { avisoInternoEmail, recordatorioEmail } from '@/lib/email-templates'
import { formatCOP } from '@/lib/format'
import { WON } from '@/lib/kpi-rules'
import { consentOf } from '@/lib/email-marketing-rules'
import {
  PLANTILLAS_DEFECTO, abVersion, campaignMetrics, fillTemplate, reminderDue, rfm,
  type CampaignMetrics, type Offer, type RfmRow,
} from '@/lib/marketing-rules'

// ───────────── Configuración ─────────────

export const OFFER_KEY = 'precios.oferta_lanzamiento'
export const OFERTA_DEFECTO: Offer = { codigo: 'LANZA-CS360', nombre: 'Oferta de inauguración', descuentoPct: 5, desde: '2026-12-03', hasta: '2026-12-12' }

const num = (v: string, d: number) => {
  const n = Number(v.replace(',', '.'))
  return Number.isFinite(n) ? n : d
}

export async function roasUmbral(): Promise<number> {
  return num(await getSetting('marketing.roas_umbral', '1.5'), 1.5)
}

export async function segmentDiscounts(): Promise<Record<'TALLER' | 'PARTICULAR', number>> {
  const [t, p] = await Promise.all([getSetting('precios.descuento_segmento.TALLER', '5'), getSetting('precios.descuento_segmento.PARTICULAR', '0')])
  return { TALLER: num(t, 5), PARTICULAR: num(p, 0) }
}

export async function launchOffer(): Promise<Offer | null> {
  const raw = await getSetting(OFFER_KEY, JSON.stringify(OFERTA_DEFECTO))
  try {
    const o = JSON.parse(raw) as Offer
    return o && typeof o.descuentoPct === 'number' ? o : null
  } catch {
    return null
  }
}

export async function followUpConfig(): Promise<{ plazoMin: number; plantillas: { A: string; B: string } }> {
  const [p, a, b] = await Promise.all([
    getSetting('seguimiento.plazo_min', '1440'),
    getSetting('seguimiento.plantilla_A', PLANTILLAS_DEFECTO.A),
    getSetting('seguimiento.plantilla_B', PLANTILLAS_DEFECTO.B),
  ])
  const plazo = Math.round(num(p, 1440))
  return { plazoMin: plazo >= 1 ? plazo : 1440, plantillas: { A: a, B: b } }
}

// ───────────── Autorización de seguimiento y baja ─────────────

// Cada finalidad tiene su propia cláusula (ver lib/email-marketing-rules.ts): la baja de promociones
// no retira la autorización de recordatorios, ni al revés.
export function followUpAllowed(commPreferences: string | null): boolean {
  return consentOf(commPreferences, 'seguimiento') === 'autorizado'
}
export function unsubscribed(commPreferences: string | null): boolean {
  return consentOf(commPreferences, 'seguimiento') === 'retirado'
}

function secret(): string {
  const s = process.env.AUTH_SECRET
  if (!s) throw new Error('AUTH_SECRET no configurado')
  return s
}
export function unsubscribeToken(customerId: string): string {
  return createHmac('sha256', secret()).update(`baja:${customerId}`).digest('base64url').slice(0, 32)
}
export function verifyUnsubscribe(customerId: string, token: string): boolean {
  const a = Buffer.from(unsubscribeToken(customerId))
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}
export function appUrl(): string {
  const u = process.env.NEXTAUTH_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://localhost:3000')
  return u.replace(/\/$/, '')
}
/**
 * Dirección pública de la empresa actual: la principal usa la raíz; las demás, /e/<slug> (ver proxy.ts).
 * Úsela en los enlaces que abre un visitante sin sesión (catálogo, baja, privacidad, clics de correos).
 */
export async function publicBase(): Promise<string> {
  const { currentTenant, PRINCIPAL_SCHEMA } = await import('@/lib/plataforma/tenancy')
  const t = await currentTenant()
  return t.schema === PRINCIPAL_SCHEMA || !t.slug ? appUrl() : `${appUrl()}/e/${t.slug}`
}
export function unsubscribeLink(customerId: string, tipo: 'seguimiento' | 'promociones' = 'seguimiento', base = appUrl()): string {
  return `${base}/baja?c=${encodeURIComponent(customerId)}&t=${unsubscribeToken(customerId)}${tipo === 'promociones' ? '&tipo=promociones' : ''}`
}

// ───────────── Campañas ─────────────

const VALID_ORDER = (o: { status: string } | null | undefined) => !!o && !['CANCELADO', 'DEVUELTO'].includes(o.status)

export async function loadCampaigns(): Promise<{ metrics: CampaignMetrics[]; umbral: number }> {
  const [campaigns, attributions, umbral] = await Promise.all([
    prisma.campaign.findMany({
      orderBy: { code: 'asc' },
      select: {
        id: true, code: true, name: true, channel: true, investment: true, startDate: true, reach: true, clicks: true, contactsRegistered: true,
        quotationsAttributed: true, salesAttributed: true, salesValueAttributed: true,
      },
    }),
    prisma.campaignAttribution.findMany({
      select: {
        campaignId: true, interactionId: true, quotationId: true,
        order: { select: { id: true, isHistorical: true, status: true, subtotal: true } },
        quotation: { select: { id: true, isHistorical: true, order: { select: { id: true, isHistorical: true, status: true, subtotal: true } } } },
      },
    }),
    roasUmbral(),
  ])
  const agg = new Map<string, { req: Set<string>; quotes: Set<string>; orders: Map<string, number> }>()
  for (const a of attributions) {
    const g = agg.get(a.campaignId) ?? { req: new Set(), quotes: new Set(), orders: new Map() }
    if (a.interactionId) g.req.add(a.interactionId)
    if (a.quotation && !a.quotation.isHistorical) g.quotes.add(a.quotation.id)
    for (const o of [a.order, a.quotation?.order]) if (o && !o.isHistorical && VALID_ORDER(o)) g.orders.set(o.id, Number(o.subtotal))
    agg.set(a.campaignId, g)
  }
  const metrics = campaignMetrics(
    campaigns.map((c) => {
      const g = agg.get(c.id)
      return {
        code: c.code, name: c.name, channel: c.channel, investment: Number(c.investment), started: c.startDate.getTime() <= Date.now(),
        reach: c.reach, clicks: c.clicks, contacts: c.contactsRegistered,
        baseQuotes: c.quotationsAttributed ?? 0, baseSales: c.salesAttributed ?? 0, baseSalesValue: Number(c.salesValueAttributed ?? 0),
        newRequests: g?.req.size ?? 0, newQuotes: g?.quotes.size ?? 0, newSales: g?.orders.size ?? 0,
        newSalesValue: [...(g?.orders.values() ?? [])].reduce((s, v) => s + v, 0),
      }
    }),
    umbral,
  )
  return { metrics, umbral }
}

/**
 * Avisa al equipo de marketing por correo (evento marketing.roas_bajo) por cada campaña con inversión cuyo ROAS está bajo el umbral.
 * Máximo un aviso por campaña cada 24 h, salvo que se fuerce desde el botón.
 */
export async function checkRoasAlerts(force = false): Promise<{ enviadas: string[]; omitidas: string[] }> {
  const { metrics, umbral } = await loadCampaigns()
  const enviadas: string[] = []
  const omitidas: string[] = []
  const since = new Date(Date.now() - 24 * 3_600_000)
  let equipo: string[] | undefined
  for (const c of metrics.filter((m) => m.bajoUmbral)) {
    if (!force) {
      const recent = await prisma.integrationEvent.findFirst({ where: { provider: { in: EMAIL_PROVIDERS }, eventType: 'marketing.roas_bajo', reference: c.code, createdAt: { gte: since } }, select: { id: true } })
      if (recent) { omitidas.push(c.code); continue }
    }
    const mensaje = `La campaña ${c.code} (${c.name}) tiene ROAS ${c.roas}× y el umbral es ${umbral}×. Inversión ${formatCOP(c.investment)}, ventas ${formatCOP(c.salesValue)}.`
    equipo ??= await internalRecipients('marketing')
    await deliverEmail('marketing.roas_bajo', c.code,
      equipo.length ? avisoInternoEmail({
        para: equipo, asunto: `Alerta de ROAS: ${c.code} está bajo el umbral`,
        mensaje: `${mensaje}\n\nRevise la inversión o el mensaje de la campaña en Marketing y campañas.`,
        enlace: `${appUrl()}/admin/marketing`, boton: 'Ver campañas y ROAS',
      }) : null,
      {
        campana: c.code, nombre: c.name, canal: c.channel, roas: c.roas, umbral, inversion: c.investment, ventas: c.salesValue,
        costoPorVenta: c.costPerSale, destinatario: 'marketing', mensaje,
      },
    )
    enviadas.push(c.code)
  }
  return { enviadas, omitidas }
}

// ───────────── Cartera RFM ─────────────

export interface RfmCustomer extends RfmRow { codigo: string; nombre: string; tipo: string }

export async function loadRfm(now = new Date()): Promise<RfmCustomer[]> {
  const orders = await prisma.order.findMany({
    where: { customerId: { not: null }, status: { notIn: ['CANCELADO', 'DEVUELTO'] } },
    select: { customerId: true, date: true, subtotal: true, customer: { select: { code: true, name: true, type: true } } },
  })
  const info = new Map(orders.map((o) => [o.customerId!, o.customer!]))
  return rfm(orders.map((o) => ({ customerId: o.customerId!, date: o.date, value: Number(o.subtotal) })), now).map((r) => ({
    ...r, codigo: info.get(r.customerId)?.code ?? '', nombre: info.get(r.customerId)?.name ?? '', tipo: info.get(r.customerId)?.type ?? '',
  }))
}

// ───────────── Recordatorios A/B ─────────────

export const REMINDER_PREFIX = 'Recordatorio'

export interface ReminderRun { enviados: { cotizacion: string; numero: number; version: string; estado: string }[]; revisadas: number }

/**
 * Envía los recordatorios que correspondan: solo clientes con autorización de seguimiento, sin baja,
 * cotización abierta y vigente, máximo dos mensajes, separados por el plazo configurado.
 * Cada envío queda como tarea «Recordatorio n/2 COT-…» con «versión:A|B» (lo leen los KPI 5 y 9).
 */
export async function processReminders(now = new Date()): Promise<ReminderRun> {
  const { plazoMin, plantillas } = await followUpConfig()
  const quotes = await prisma.quotation.findMany({
    where: {
      deletedAt: null, isHistorical: false, status: { in: ['ENVIADA', 'EN_SEGUIMIENTO', 'COTIZADA'] },
      sentAt: { not: null, lte: new Date(now.getTime() - plazoMin * 60_000) },
      customer: { commPreferences: { contains: 'Seguimiento comercial: autorizado' } },
    },
    select: {
      id: true, number: true, status: true, sentAt: true, validUntil: true, total: true,
      customer: { select: { id: true, name: true, email: true, commPreferences: true } },
      items: { select: { description: true }, take: 1 },
      tasks: { where: { title: { startsWith: REMINDER_PREFIX } }, select: { createdAt: true } },
    },
    take: 200,
  })
  const enviados: ReminderRun['enviados'] = []
  for (const q of quotes) {
    const due = reminderDue({
      status: q.status, sentAt: q.sentAt, validUntil: q.validUntil,
      seguimientoAutorizado: followUpAllowed(q.customer?.commPreferences ?? null), dadoDeBaja: unsubscribed(q.customer?.commPreferences ?? null),
      enviados: q.tasks.map((t) => t.createdAt),
    }, now, plazoMin)
    if (!due.enviar || !q.customer) continue
    const version = abVersion(q.number)
    // La tarea se crea primero (y es única por número) para no enviar dos veces si dos procesos coinciden.
    const title = `${REMINDER_PREFIX} ${due.numero}/2 ${q.number}`
    const exists = await prisma.followUpTask.findFirst({ where: { quotationId: q.id, title }, select: { id: true } })
    if (exists) continue
    const mensaje = fillTemplate(plantillas[version], {
      nombre: q.customer.name.split(' ')[0], cotizacion: q.number, producto: q.items[0]?.description ?? 'su repuesto',
      total: formatCOP(Number(q.total)), vigencia: q.validUntil ? q.validUntil.toISOString().slice(0, 10) : 'la fecha indicada',
    })
    const task = await prisma.followUpTask.create({
      data: {
        title, description: `versión:${version} · automático · ${mensaje}`.slice(0, 1000), dueDate: now, status: 'COMPLETADA', completedAt: now,
        priority: 'MEDIA', customerId: q.customer.id, quotationId: q.id,
      },
      select: { id: true },
    })
    const asunto = `Su cotización ${q.number} sigue disponible`
    const base = await publicBase()
    const enlaceBaja = unsubscribeLink(q.customer.id, 'seguimiento', base)
    const estado = q.customer.email
      ? await deliverEmail('recordatorio.cotizacion', q.number,
          recordatorioEmail({ para: q.customer.email, asunto, mensaje, enlaceBaja, enlace: `${base}/catalogo`, cliente: q.customer.id }),
          { cotizacion: q.number, para: q.customer.email, cliente: q.customer.name, numero: due.numero, version, asunto, mensaje, enlaceBaja },
          `recordatorio-${q.number}-${due.numero}`,
        )
      : 'SIN_CORREO'
    if (q.status === 'ENVIADA') {
      await prisma.quotation.update({ where: { id: q.id }, data: { status: 'EN_SEGUIMIENTO', history: { create: { fromStatus: 'ENVIADA', toStatus: 'EN_SEGUIMIENTO', note: `Recordatorio automático ${due.numero}/2 (versión ${version})`, userName: 'Sistema (seguimiento)' } } } })
    }
    await prisma.auditLog.create({ data: { userName: 'Sistema (seguimiento)', action: 'RECORDATORIO_AUTOMATICO', entity: 'FollowUpTask', entityId: task.id, details: { cotizacion: q.number, numero: due.numero, version, envio: estado } } })
    enviados.push({ cotizacion: q.number, numero: due.numero, version, estado })
  }
  return { enviados, revisadas: quotes.length }
}

export interface AbResult { version: string; enviados: number; cotizaciones: number; ganadas: number; conversion: number | null }

/** Conversión por versión: cotizaciones con recordatorio de esa versión que terminaron ganadas. */
export async function loadAbResults(): Promise<{ resultados: AbResult[]; recientes: { titulo: string; fecha: Date; version: string; estado: string; cliente: string }[] }> {
  const tasks = await prisma.followUpTask.findMany({
    where: { title: { startsWith: REMINDER_PREFIX }, quotationId: { not: null } },
    orderBy: { createdAt: 'desc' },
    select: { title: true, createdAt: true, description: true, quotationId: true, quotation: { select: { status: true } }, customer: { select: { name: true } } },
  })
  const resultados = (['A', 'B'] as const).map((v) => {
    const t = tasks.filter((x) => /versi[oó]n\s*:\s*([AB])/i.exec(x.description ?? '')?.[1]?.toUpperCase() === v)
    const quotes = new Map(t.map((x) => [x.quotationId!, x.quotation?.status ?? '']))
    const ganadas = [...quotes.values()].filter((s) => WON.has(s)).length
    return { version: v, enviados: t.length, cotizaciones: quotes.size, ganadas, conversion: quotes.size ? Math.round((ganadas / quotes.size) * 1000) / 10 : null }
  })
  return {
    resultados,
    recientes: tasks.slice(0, 15).map((t) => ({
      titulo: t.title, fecha: t.createdAt, version: /versi[oó]n\s*:\s*([AB])/i.exec(t.description ?? '')?.[1]?.toUpperCase() ?? '—',
      estado: t.quotation?.status ?? '', cliente: t.customer?.name ?? '',
    })),
  }
}
