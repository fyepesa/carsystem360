// Límite de intentos de inicio de sesión. Se aplica dentro de `authorize` de next-auth, así cubre tanto el
// formulario (/api/auth/callback/credentials) como /api/auth/login, que pasan por el mismo proveedor.
//
// Tres capas:
// 1. Por IP, en memoria (10 intentos por minuto): rápido, frena ráfagas desde una misma máquina.
// 2. Por cuenta, en la base (10 intentos fallidos en 15 minutos): los fallos se guardan en AuditLog
//    (entity 'Login', entityId = correo), así el conteo es el mismo en todas las instancias de Vercel
//    y no se reinicia cuando una instancia nueva arranca. Usa el índice (entity, entityId) existente.
// 3. Por IP, en la base (30 fallos en 15 minutos, entity 'LoginIP' con la huella de la IP): frena a quien prueba
//    una misma contraseña contra muchas cuentas.
import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { rateLimit } from '@/lib/rate-limit'

export const LOGIN_LIMITS = {
  ipMax: 10,
  ipWindowMs: 60_000,
  accountMaxFailures: 10,
  accountWindowMs: 15 * 60_000,
  ipMaxFailures: 30,
} as const

type Db = Pick<PrismaClient, 'auditLog'>

export function ipFrom(headers: Headers | undefined | null): string {
  const fwd = headers?.get('x-forwarded-for')
  return (fwd?.split(',')[0] ?? headers?.get('x-real-ip') ?? 'desconocida').trim() || 'desconocida'
}

const ipKey = (ip: string) => createHash('sha256').update(`login:${ip}`).digest('hex').slice(0, 32)

/** Devuelve los segundos de espera si el intento debe bloquearse, o null si puede continuar. */
export async function loginBlocked(db: Db, email: string, ip: string): Promise<number | null> {
  const byIp = rateLimit(`login-ip:${ip}`, LOGIN_LIMITS.ipMax, LOGIN_LIMITS.ipWindowMs)
  if (!byIp.ok) return byIp.retryAfterSec
  const since = new Date(Date.now() - LOGIN_LIMITS.accountWindowMs)
  const recent = (entity: string, entityId: string, take: number) =>
    db.auditLog.findMany({
      where: { entity, entityId, action: 'INICIO_SESION_FALLIDO', createdAt: { gte: since } },
      select: { createdAt: true },
      orderBy: { createdAt: 'asc' },
      take,
    })
  const [account, network] = await Promise.all([
    recent('Login', email, LOGIN_LIMITS.accountMaxFailures),
    recent('LoginIP', ipKey(ip), LOGIN_LIMITS.ipMaxFailures),
  ])
  const full = account.length >= LOGIN_LIMITS.accountMaxFailures ? account : network.length >= LOGIN_LIMITS.ipMaxFailures ? network : null
  if (!full) return null
  const unlockAt = full[0].createdAt.getTime() + LOGIN_LIMITS.accountWindowMs
  return Math.max(1, Math.ceil((unlockAt - Date.now()) / 1000))
}

/** Registra un intento fallido (correo o contraseña incorrectos) para el conteo por cuenta y por IP. */
export async function recordLoginFailure(db: Db, email: string, ip: string): Promise<void> {
  await db.auditLog.createMany({
    data: [
      { userName: email, action: 'INICIO_SESION_FALLIDO', entity: 'Login', entityId: email, details: { ip } },
      { action: 'INICIO_SESION_FALLIDO', entity: 'LoginIP', entityId: ipKey(ip) },
    ],
  })
}
