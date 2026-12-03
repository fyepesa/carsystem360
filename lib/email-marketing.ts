// E-mail marketing (Marketing y Campañas → E-mail marketing): base de clientes con su autorización,
// envío de promociones (evento email.promocion) por Resend o, como respaldo, por Make; clics, bajas y rebotes por envío.
// Sin cambios de esquema: cada envío es una Campaign (canal «Correo electrónico») y los eventos
// (entregas, clics, bajas) quedan en IntegrationEvent con la campaña como referencia.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { prisma } from '@/lib/db'
import { getSetting } from '@/lib/settings'
import { EMAIL_PROVIDERS, deliverEmail, deliverEmailDetailed, emailProvider, resendSentToday } from '@/lib/email'
import { oneClickUrl } from '@/lib/email-templates'
import { nextCode, withCodeRetry } from '@/lib/api'
import { appUrl, launchOffer, loadCampaigns, loadRfm, unsubscribeLink } from '@/lib/marketing'
import { offerActive } from '@/lib/marketing-rules'
import {
  PLANTILLA_DEFECTO, cupoDisponible, describeSegment, fillVars, matchesSegment, promoStatus, renderPromoEmail,
  greetingName, type EstadoEnvio, type FiltroSegmento, type MetricasEnvio,
} from '@/lib/email-marketing-rules'

export const EMAIL_CHANNEL = 'Correo electrónico'
export const EMAIL_EVENT = 'email.promocion'
export const LIMITE_DEFECTO = 100
/** Tope por envío: el envío corre dentro de una función de Vercel (60 s). */
export const MAX_POR_ENVIO = 200
/** Correos que se guardan cada día para cotizaciones, respuestas y recordatorios cuando se envía por Resend. */
export const RESERVA_DEFECTO = 20

// ───────────── Base de clientes ─────────────

export interface AudienceRow {
  id: string
  codigo: string
  nombre: string
  /** Cómo saludar: nombre de pila del particular o del contacto del taller (si no hay, el nombre del taller). */
  saludo: string
  tipo: string
  ciudad: string | null
  correo: string | null
  rfm: string | null
  estado: EstadoEnvio
  autorizacion: string | null
}

export async function loadAudience(withRfm: boolean): Promise<AudienceRow[]> {
  const [customers, rfm] = await Promise.all([
    prisma.customer.findMany({
      where: { deletedAt: null },
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true, contactName: true, type: true, city: true, email: true, active: true, dataConsent: true, commPreferences: true },
    }),
    withRfm ? loadRfm() : Promise.resolve([]),
  ])
  const seg = new Map(rfm.map((r) => [r.customerId, r.segmento as string]))
  return customers.map((c) => ({
    id: c.id, codigo: c.code, nombre: c.name, saludo: greetingName(c.type, c.name, c.contactName), tipo: c.type, ciudad: c.city, correo: c.email?.trim() || null,
    rfm: withRfm ? seg.get(c.id) ?? 'Sin compras' : null,
    estado: promoStatus(c), autorizacion: c.commPreferences,
  }))
}

export function selectRecipients(rows: AudienceRow[], f: FiltroSegmento): AudienceRow[] {
  return rows.filter((r) => r.estado === 'apto' && matchesSegment({ type: r.tipo, city: r.ciudad, rfm: r.rfm }, f))
}

// ───────────── Configuración ─────────────

export async function dailyLimit(): Promise<number> {
  const n = Number(await getSetting('email.limite_diario', String(LIMITE_DEFECTO)))
  return Number.isInteger(n) && n > 0 ? n : LIMITE_DEFECTO
}

/** Inicio del día en Colombia (UTC-5, sin horario de verano). */
export function startOfDayCO(now = new Date()): Date {
  const co = new Date(now.getTime() - 5 * 3600_000)
  return new Date(Date.UTC(co.getUTCFullYear(), co.getUTCMonth(), co.getUTCDate(), 5))
}

/** Reserva diaria para correos transaccionales (solo aplica con Resend, cuyo cupo diario es compartido). */
export async function transactionalReserve(): Promise<number> {
  if (emailProvider() !== 'resend') return 0
  const n = Number(await getSetting('email.reserva_transaccional', String(RESERVA_DEFECTO)))
  return Number.isInteger(n) && n >= 0 ? n : RESERVA_DEFECTO
}

/**
 * Correos que ya cuentan contra el límite diario.
 * Con Resend: todos los correos del día (el cupo de Resend es uno solo y se reinicia a medianoche UTC) más la reserva
 * para los transaccionales. Con Make: solo las promociones del día en Colombia, como antes.
 */
export async function sentToday(now = new Date()): Promise<number> {
  if (emailProvider() === 'resend') return (await resendSentToday(now)) + (await transactionalReserve())
  return prisma.integrationEvent.count({ where: { provider: 'make', eventType: EMAIL_EVENT, status: 'ENVIADO', createdAt: { gte: startOfDayCO(now) } } })
}

/** Variables de la plantilla con la oferta vigente (o la configurada, aunque no esté vigente). */
export async function offerVars(): Promise<{ vars: Record<string, string>; vigente: boolean }> {
  const o = await launchOffer()
  const vigente = offerActive(o, new Date())
  return {
    vigente,
    vars: {
      oferta: o?.nombre ?? 'oferta del mes', descuento: o ? `${o.descuentoPct} %` : '', codigo: o?.codigo ?? '',
      hasta: o?.hasta ? new Date(`${o.hasta}T12:00:00Z`).toLocaleDateString('es-CO', { day: 'numeric', month: 'long' }) : '',
    },
  }
}

// ───────────── Enlaces firmados (clic) ─────────────

function secret(): string {
  const s = process.env.AUTH_SECRET
  if (!s) throw new Error('AUTH_SECRET no configurado')
  return s
}
export function clickToken(campaign: string, customerId: string): string {
  return createHmac('sha256', secret()).update(`clic:${campaign}:${customerId}`).digest('base64url').slice(0, 24)
}
export function verifyClick(campaign: string, customerId: string, token: string): boolean {
  const a = Buffer.from(clickToken(campaign, customerId))
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}
export function clickLink(campaign: string, customerId: string): string {
  return `${appUrl()}/api/publico/clic?m=${encodeURIComponent(campaign)}&u=${encodeURIComponent(customerId)}&t=${clickToken(campaign, customerId)}`
}
export function linkCode(campaignCode: string): string {
  return `EMAIL-${campaignCode.replace(/^CMP-/, '')}`
}

// ───────────── Envío ─────────────

export interface EnvioInput {
  asunto: string
  mensaje: string
  filtro: FiltroSegmento
  usuario: { id: string; name: string; email: string }
}

function personalize(input: Pick<EnvioInput, 'asunto' | 'mensaje'>, vars: Record<string, string>, saludo: string, enlace: string, enlaceBaja: string) {
  const data = { ...vars, nombre: saludo, enlace }
  return renderPromoEmail({ asunto: fillVars(input.asunto, data), mensaje: fillVars(input.mensaje, data), enlace, enlaceBaja })
}

/** Correo de prueba al usuario que lo pide (no cuenta en métricas ni crea campaña). */
export async function sendTest(input: Omit<EnvioInput, 'filtro'>): Promise<{ status: string; detalle?: string }> {
  const { vars } = await offerVars()
  const enlace = `${appUrl()}/catalogo`
  const mail = personalize(input, vars, input.usuario.name.split(' ')[0], enlace, `${appUrl()}/baja`)
  const asunto = `[PRUEBA] ${mail.asunto}`
  return deliverEmailDetailed(EMAIL_EVENT, 'PRUEBA', { para: input.usuario.email, asunto, html: mail.html, texto: mail.texto }, {
    prueba: true, para: input.usuario.email, cliente: input.usuario.name,
    asunto, html: mail.html, texto: mail.texto, enlaceBaja: `${appUrl()}/baja`,
  })
}

export interface EnvioResult { campana: string; destinatarios: number; enviados: number; errores: number; noConfigurado: number; omitidosPorCupo: number }

export async function sendCampaign(input: EnvioInput): Promise<EnvioResult> {
  const [rows, limite, hoy, { vars }] = await Promise.all([loadAudience(Boolean(input.filtro.rfm && input.filtro.rfm !== 'TODOS')), dailyLimit(), sentToday(), offerVars()])
  const todos = selectRecipients(rows, input.filtro)
  const cupo = Math.min(cupoDisponible(limite, hoy), MAX_POR_ENVIO)
  const lote = todos.slice(0, cupo)
  if (lote.length === 0) return { campana: '', destinatarios: todos.length, enviados: 0, errores: 0, noConfigurado: 0, omitidosPorCupo: todos.length }

  const now = new Date()
  const campaign = await withCodeRetry(async () => {
    const codes = await prisma.campaign.findMany({ select: { code: true } })
    const code = nextCode(codes.map((c) => c.code), 'CMP-', 2)
    return prisma.campaign.create({
      data: {
        code, name: `E-mail: ${input.asunto}`.slice(0, 120), channel: EMAIL_CHANNEL, type: 'Difusión', startDate: now, endDate: null,
        objective: describeSegment(input.filtro), investment: 0, utmCampaign: linkCode(code), publicationsCount: 1, clicks: 0,
        measurementNote: `Envío de e-mail marketing por ${input.usuario.name}. Clics, solicitudes y ventas se miden con el enlace ?c=${linkCode(code)}.`,
        sourceFile: 'email',
      },
      select: { id: true, code: true },
    })
  })

  const counts = { ENVIADO: 0, ERROR: 0, NO_CONFIGURADO: 0 }
  // De a 4 en paralelo con una pausa corta: Resend admite 10 solicitudes por segundo y Make recibe el lote sin saturarse.
  for (let i = 0; i < lote.length; i += 4) {
    const t0 = Date.now()
    const results = await Promise.all(
      lote.slice(i, i + 4).map((r) => {
        const enlace = clickLink(campaign.code, r.id)
        const baja = `${unsubscribeLink(r.id, 'promociones')}&m=${encodeURIComponent(campaign.code)}`
        const mail = personalize(input, vars, r.saludo, enlace, baja)
        return deliverEmail(EMAIL_EVENT, campaign.code,
          { para: r.correo!, asunto: mail.asunto, html: mail.html, texto: mail.texto, bajaUrl: oneClickUrl(baja), cliente: r.id },
          { campana: campaign.code, para: r.correo, cliente: r.nombre, asunto: mail.asunto, html: mail.html, texto: mail.texto, enlaceBaja: baja },
          `${campaign.code}-${r.id}`,
        )
      }),
    )
    for (const s of results) counts[s]++
    const wait = 500 - (Date.now() - t0)
    if (wait > 0 && i + 4 < lote.length) await new Promise((res) => setTimeout(res, wait))
  }
  await prisma.campaign.update({ where: { id: campaign.id }, data: { reach: counts.ENVIADO } })
  return {
    campana: campaign.code, destinatarios: todos.length, enviados: counts.ENVIADO, errores: counts.ERROR,
    noConfigurado: counts.NO_CONFIGURADO, omitidosPorCupo: todos.length - lote.length,
  }
}

// ───────────── Métricas por envío ─────────────

export interface EnvioRow extends MetricasEnvio { codigo: string; asunto: string; segmento: string; fecha: Date }

export async function loadEnvios(): Promise<EnvioRow[]> {
  const campaigns = await prisma.campaign.findMany({
    where: { channel: EMAIL_CHANNEL, sourceFile: 'email' },
    orderBy: { createdAt: 'desc' },
    take: 30,
    select: { code: true, name: true, objective: true, startDate: true },
  })
  if (!campaigns.length) return []
  const codes = campaigns.map((c) => c.code)
  const [entregas, eventos, { metrics }] = await Promise.all([
    prisma.integrationEvent.groupBy({ by: ['reference', 'status'], where: { provider: { in: EMAIL_PROVIDERS }, eventType: EMAIL_EVENT, reference: { in: codes } }, _count: { _all: true } }),
    prisma.integrationEvent.findMany({ where: { provider: 'email', reference: { in: codes } }, select: { reference: true, eventType: true, payload: true } }),
    loadCampaigns(),
  ])
  const byCode = new Map(metrics.map((m) => [m.code, m]))
  return campaigns.map((c) => {
    const st = entregas.filter((e) => e.reference === c.code)
    const n = (s?: string) => st.filter((e) => !s || e.status === s).reduce((a, e) => a + e._count._all, 0)
    const ev = eventos.filter((e) => e.reference === c.code)
    const uniq = (t: string) => new Set(ev.filter((e) => e.eventType === t).map((e) => (e.payload as { cliente?: string } | null)?.cliente ?? '')).size
    const m = byCode.get(c.code)
    return {
      codigo: c.code, asunto: c.name.replace(/^E-mail: /, ''), segmento: c.objective ?? '', fecha: c.startDate,
      // Rebotes y quejas llegan por el webhook de Resend; los entregados descuentan los rebotes.
      destinatarios: n(), entregados: Math.max(0, n('ENVIADO') - uniq('email.rebotado')), errores: n('ERROR') + n('NO_CONFIGURADO'),
      clicsUnicos: uniq('email.clic'), bajas: uniq('email.baja'), rebotes: uniq('email.rebotado'), quejas: uniq('email.queja'),
      solicitudes: m?.newRequests ?? 0, ventas: m?.newSales ?? 0, valorVentas: m?.newSalesValue ?? 0,
    }
  })
}

export { PLANTILLA_DEFECTO }
