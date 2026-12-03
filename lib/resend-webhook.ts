// Webhook de Resend (firmado con Svix): verificación de la firma y traducción de eventos.
// Reglas puras (solo node:crypto), para Vitest.
import { createHmac, timingSafeEqual } from 'node:crypto'

/** Tolerancia de la marca de tiempo: 5 minutos, para que un mensaje capturado no se pueda reenviar después. */
export const TOLERANCIA_S = 5 * 60

/**
 * Verifica la firma Svix: HMAC-SHA256 de "<svix-id>.<svix-timestamp>.<cuerpo crudo>" con la clave whsec_ (base64),
 * comparada contra cada firma "v1,<base64>" de la cabecera svix-signature.
 */
export function verifySvix(
  secret: string, headers: { id: string | null; timestamp: string | null; signature: string | null }, body: string, nowS = Math.floor(Date.now() / 1000),
): boolean {
  const { id, timestamp, signature } = headers
  if (!secret || !id || !timestamp || !signature) return false
  const ts = Number(timestamp)
  if (!Number.isInteger(ts) || Math.abs(nowS - ts) > TOLERANCIA_S) return false
  let key: Buffer
  try {
    key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64')
  } catch {
    return false
  }
  if (!key.length) return false
  const expected = Buffer.from(createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64'))
  return signature.split(' ').some((part) => {
    const [version, sig] = part.split(',')
    if (version !== 'v1' || !sig) return false
    const got = Buffer.from(sig)
    return got.length === expected.length && timingSafeEqual(got, expected)
  })
}

/** Eventos de Resend que se registran y cómo se llaman en CarSystem 360. */
export const EVENTOS: Record<string, string> = {
  'email.delivered': 'email.entregado',
  'email.bounced': 'email.rebotado',
  'email.complained': 'email.queja',
  'email.delivery_delayed': 'email.retrasado',
  'email.failed': 'email.fallido',
  'email.suppressed': 'email.suprimido',
}

export interface ResendEvent {
  type: string
  created_at?: string
  data?: { email_id?: string; to?: string[] | string; subject?: string; bounce?: { type?: string; subType?: string; message?: string } }
}

/** Finalidad de la autorización que se retira si el cliente marca el correo como spam. */
export function finalidadPorEvento(eventType: string | null | undefined): 'promociones' | 'seguimiento' | null {
  if (eventType === 'email.promocion') return 'promociones'
  if (eventType === 'recordatorio.cotizacion') return 'seguimiento'
  return null
}
