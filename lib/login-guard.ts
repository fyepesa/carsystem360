// Límite de intentos de inicio de sesión. Se aplica dentro de `authorize` de next-auth, así cubre tanto el
// formulario (/api/auth/callback/credentials) como /api/auth/login, que pasan por el mismo proveedor.
//
// Dos capas:
// 1. Por IP, en memoria (10 intentos por minuto): rápido, frena ráfagas desde una misma máquina.
// 2. Por cuenta, en la base (10 intentos fallidos en 15 minutos): los fallos se guardan en AuditLog
//    (entity 'Login', entityId = correo), así el conteo es el mismo en todas las instancias de Vercel
//    y no se reinicia cuando una instancia nueva arranca. Usa el índice (entity, entityId) existente.
import type { PrismaClient } from '@prisma/client'
import { rateLimit } from '@/lib/rate-limit'

export const LOGIN_LIMITS = {
  ipMax: 10,
  ipWindowMs: 60_000,
  accountMaxFailures: 10,
  accountWindowMs: 15 * 60_000,
} as const

type Db = Pick<PrismaClient, 'auditLog'>

export function ipFrom(headers: Headers | undefined | null): string {
  const fwd = headers?.get('x-forwarded-for')
  return (fwd?.split(',')[0] ?? headers?.get('x-real-ip') ?? 'desconocida').trim() || 'desconocida'
}

/** Devuelve los segundos de espera si el intento debe bloquearse, o null si puede continuar. */
export async function loginBlocked(db: Db, email: string, ip: string): Promise<number | null> {
  const byIp = rateLimit(`login-ip:${ip}`, LOGIN_LIMITS.ipMax, LOGIN_LIMITS.ipWindowMs)
  if (!byIp.ok) return byIp.retryAfterSec
  const since = new Date(Date.now() - LOGIN_LIMITS.accountWindowMs)
  const failures = await db.auditLog.findMany({
    where: { entity: 'Login', entityId: email, action: 'INICIO_SESION_FALLIDO', createdAt: { gte: since } },
    select: { createdAt: true },
    orderBy: { createdAt: 'asc' },
    take: LOGIN_LIMITS.accountMaxFailures,
  })
  if (failures.length < LOGIN_LIMITS.accountMaxFailures) return null
  const unlockAt = failures[0].createdAt.getTime() + LOGIN_LIMITS.accountWindowMs
  return Math.max(1, Math.ceil((unlockAt - Date.now()) / 1000))
}

/** Registra un intento fallido (correo o contraseña incorrectos) para el conteo por cuenta. */
export async function recordLoginFailure(db: Db, email: string, ip: string): Promise<void> {
  await db.auditLog.create({ data: { userName: email, action: 'INICIO_SESION_FALLIDO', entity: 'Login', entityId: email, details: { ip } } })
}
