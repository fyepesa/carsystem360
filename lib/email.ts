// Capa única de envío de correos.
// Con RESEND_API_KEY el correo sale directo por Resend (https://resend.com); sin ella, o con EMAIL_PROVIDER=make,
// el evento sigue yendo al webhook de Make como antes (respaldo). Cada intento queda en IntegrationEvent:
// provider 'resend' (con el id del mensaje, para cruzar entregas y rebotes) o 'make'.
import { prisma } from '@/lib/db'
import { getSetting } from '@/lib/settings'
import { notifyMake, type NotifyStatus } from '@/lib/notify'
import { parseRecipients } from '@/lib/email-templates'
import { integrationEnv } from '@/lib/plataforma/tenancy'

export type Proveedor = 'resend' | 'make'

/** Proveedores que cuentan como envío de correo (para cupos y métricas). */
export const EMAIL_PROVIDERS: Proveedor[] = ['resend', 'make']

/** Remitente de prueba de Resend: solo entrega al correo dueño de la cuenta, hasta verificar un dominio propio. */
export const RESEND_TEST_FROM = 'Carsystem 360 <onboarding@resend.dev>'

export function emailProvider(): Proveedor {
  if (process.env.EMAIL_PROVIDER?.trim().toLowerCase() === 'make') return 'make'
  return process.env.RESEND_API_KEY?.trim() ? 'resend' : 'make'
}

export function emailFrom(): string {
  return process.env.EMAIL_FROM?.trim() || RESEND_TEST_FROM
}

/** true mientras se use el remitente de prueba de Resend (sin dominio verificado). */
export function usingTestSender(): boolean {
  return emailProvider() === 'resend' && /@resend\.dev>?$/i.test(emailFrom())
}

/** Texto corto para mostrar en los módulos: por dónde salen los correos hoy. */
export function providerLabel(): string {
  if (emailProvider() === 'make') return process.env.MAKE_WEBHOOK_URL ? 'Make (webhook)' : 'sin configurar (falta RESEND_API_KEY o MAKE_WEBHOOK_URL)'
  return usingTestSender() ? 'Resend, remitente de prueba (solo llega al correo de la cuenta)' : `Resend (${emailFrom()})`
}

export interface Mensaje {
  para: string | string[]
  asunto: string
  html: string
  texto: string
  /** URL de baja de un clic (cabeceras List-Unsubscribe, RFC 8058). */
  bajaUrl?: string
  /** Id del cliente, para cruzar rebotes y quejas con su autorización. */
  cliente?: string
}

interface ResendResult { status: NotifyStatus; id?: string; detalle?: string }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Envía un correo por la API de Resend. Reintenta una vez si Resend pide bajar el ritmo (429 rate_limit). */
export async function sendViaResend(m: Mensaje, idempotencyKey?: string): Promise<ResendResult> {
  const key = process.env.RESEND_API_KEY?.trim()
  if (!key) return { status: 'NO_CONFIGURADO', detalle: 'Falta RESEND_API_KEY' }
  const to = Array.isArray(m.para) ? m.para : [m.para]
  const headers: Record<string, string> = {}
  if (m.bajaUrl) {
    headers['List-Unsubscribe'] = `<${m.bajaUrl}>`
    headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click'
  }
  const replyTo = process.env.EMAIL_REPLY_TO?.trim()
  const body = JSON.stringify({
    from: emailFrom(), to, subject: m.asunto, html: m.html, text: m.texto,
    ...(replyTo ? { reply_to: replyTo } : {}),
    ...(Object.keys(headers).length ? { headers } : {}),
  })
  for (let intento = 0; intento < 2; intento++) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'User-Agent': 'carsystem360/1.0',
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey.slice(0, 256) } : {}),
        },
        body,
        signal: AbortSignal.timeout(10_000),
      })
      const json = (await res.json().catch(() => null)) as { id?: string; name?: string; message?: string } | null
      if (res.ok) return { status: 'ENVIADO', id: json?.id }
      if (res.status === 429 && json?.name === 'rate_limit_exceeded' && intento === 0) { await sleep(1100); continue }
      return { status: 'ERROR', detalle: `HTTP ${res.status}${json?.name ? ` ${json.name}` : ''}${json?.message ? `: ${json.message}` : ''}`.slice(0, 300) }
    } catch (e) {
      return { status: 'ERROR', detalle: e instanceof Error ? e.message : 'Error de red' }
    }
  }
  return { status: 'ERROR', detalle: 'Resend pidió bajar el ritmo de envío (rate limit).' }
}

/**
 * Envía un correo por el proveedor activo y lo registra. Nunca lanza error.
 * - Resend: usa `mensaje` (ya armado en HTML y texto). Sin destinatario queda NO_CONFIGURADO.
 * - Make: manda `makePayload` al webhook, con los mismos campos de siempre (los escenarios existentes no cambian).
 */
export async function deliverEmail(
  eventType: string, reference: string, mensaje: Mensaje | null, makePayload: Record<string, unknown>, idempotencyKey?: string,
): Promise<NotifyStatus> {
  return (await deliverEmailDetailed(eventType, reference, mensaje, makePayload, idempotencyKey)).status
}

/** Igual que deliverEmail, pero devuelve también el motivo del rechazo (para mostrarlo en pantalla). */
export async function deliverEmailDetailed(
  eventType: string, reference: string, mensaje: Mensaje | null, makePayload: Record<string, unknown>, idempotencyKey?: string,
): Promise<{ status: NotifyStatus; detalle?: string }> {
  if (emailProvider() === 'make') return { status: await notifyMake(eventType, reference, makePayload) }
  const to = mensaje ? (Array.isArray(mensaje.para) ? mensaje.para : [mensaje.para]).filter(Boolean) : []
  const r: ResendResult = mensaje && to.length
    ? await sendViaResend({ ...mensaje, para: to }, idempotencyKey)
    : { status: 'NO_CONFIGURADO', detalle: 'Sin destinatario' }
  try {
    await prisma.integrationEvent.create({
      // Como con Make, el registro omite el correo del destinatario: solo lo necesario para auditar y cruzar el webhook.
      data: { provider: 'resend', eventType, status: r.status, reference, payload: { id: r.id ?? null, detalle: r.detalle ?? null, cliente: mensaje?.cliente ?? null } },
    })
  } catch (e) {
    console.error('No se pudo registrar el envío de correo', e)
  }
  return { status: r.status, detalle: r.detalle }
}

/** Explica en español los rechazos más comunes de Resend. */
export function explainResendError(detalle: string | undefined): string {
  const d = detalle ?? ''
  const dom = /The (\S+) domain is not verified/i.exec(d)?.[1]
  if (dom) return `Resend rechazó el correo porque el dominio ${dom} no está verificado. Revise en resend.com/domains que aparezca como «Verified» y que EMAIL_FROM use exactamente ese dominio.`
  if (/only send testing emails/i.test(d)) return 'Resend rechazó el correo: con el remitente de prueba solo se puede enviar al correo dueño de la cuenta. Configure EMAIL_FROM con un dominio verificado.'
  if (/daily_quota_exceeded|monthly_quota_exceeded/i.test(d)) return 'Se alcanzó el cupo de Resend (100 al día o 3.000 al mes en el plan gratuito).'
  if (/HTTP 401|HTTP 403 .*api key|invalid_api_key|restricted_api_key/i.test(d)) return 'Resend no aceptó la clave: revise RESEND_API_KEY en Vercel (permiso de envío) y redespliegue.'
  return `Resend no aceptó el correo${d ? `: ${d}` : ''}.`
}

// ───────────── Destinatarios internos ─────────────

export type Equipo = 'asesores' | 'marketing'

/** Correos del equipo (parámetro correo.asesores / correo.marketing; si falta, EMAIL_INTERNO). */
export async function internalRecipients(equipo: Equipo): Promise<string[]> {
  const v = await getSetting(`correo.${equipo}`, '')
  return parseRecipients(v || (await integrationEnv()).EMAIL_INTERNO || '')
}

// ───────────── Cupo diario ─────────────

/** Inicio del día del cupo de Resend (se reinicia a medianoche UTC, 7:00 p. m. en Colombia). */
export function startOfDayUTC(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
}

/** Correos aceptados por Resend hoy (todos los tipos: cotizaciones, respuestas, recordatorios, alertas y promociones). */
export async function resendSentToday(now = new Date()): Promise<number> {
  return prisma.integrationEvent.count({ where: { provider: 'resend', status: 'ENVIADO', createdAt: { gte: startOfDayUTC(now) } } })
}
