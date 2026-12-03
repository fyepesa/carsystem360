// Autenticación de las tareas programadas (Vercel Schedules/Cron o un programador externo):
// cabecera «Authorization: Bearer <CRON_SECRET>», con CRON_SECRET de al menos 16 caracteres.
import { timingSafeEqual } from 'node:crypto'

export function cronOk(req: Request): boolean {
  const secret = process.env.CRON_SECRET
  const auth = req.headers.get('authorization') ?? ''
  if (!secret || secret.length < 16) return false
  const a = Buffer.from(auth)
  const b = Buffer.from(`Bearer ${secret}`)
  return a.length === b.length && timingSafeEqual(a, b)
}
