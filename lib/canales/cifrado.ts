// Cifrado de las credenciales de cada canal (AES-256-GCM). La llave sale de CHANNEL_SECRETS_KEY o, si no está
// definida, de AUTH_SECRET. Si se cambia esa variable, las credenciales guardadas dejan de abrirse y hay que
// volver a escribirlas en Configuración › Canales de venta.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

function key(): Buffer {
  const base = process.env.CHANNEL_SECRETS_KEY?.trim() || process.env.AUTH_SECRET?.trim()
  if (!base || base.length < 16) throw new Error('Falta CHANNEL_SECRETS_KEY (o AUTH_SECRET) para cifrar las credenciales de los canales.')
  return createHash('sha256').update(`carsystem360:canales:${base}`).digest()
}

/** Formato: v1.<iv base64url>.<tag base64url>.<cifrado base64url> */
export function encrypt(plain: string): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key(), iv)
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), data.toString('base64url')].join('.')
}

export function decrypt(token: string): string {
  const [v, iv, tag, data] = token.split('.')
  if (v !== 'v1' || !iv || !tag || !data) throw new Error('Credencial cifrada con un formato desconocido.')
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'))
  d.setAuthTag(Buffer.from(tag, 'base64url'))
  try {
    return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8')
  } catch {
    throw new Error('No se pudo abrir la credencial guardada (¿cambió CHANNEL_SECRETS_KEY o AUTH_SECRET?). Vuelva a escribirla.')
  }
}

/** Muestra solo los últimos 4 caracteres de una clave. */
export const hint = (secret: string) => (secret.length > 8 ? `…${secret.slice(-4)}` : '…')

/** Secreto aleatorio para firmar webhooks (WooCommerce lo recibe al registrar el webhook). */
export const randomSecret = () => randomBytes(32).toString('base64url')
