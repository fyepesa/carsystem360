// Límite de peticiones en memoria por instancia (ventana deslizante). En Vercel cada instancia
// lleva su propio conteo: frena abusos básicos del formulario público sin depender de otro servicio.
const hits = new Map<string, number[]>()

export function rateLimit(key: string, max: number, windowMs: number): { ok: true } | { ok: false; retryAfterSec: number } {
  const now = Date.now()
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
  if (recent.length >= max) {
    hits.set(key, recent)
    return { ok: false, retryAfterSec: Math.ceil((windowMs - (now - recent[0])) / 1000) }
  }
  recent.push(now)
  hits.set(key, recent)
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k)
  return { ok: true }
}

export function clientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for')
  return (fwd?.split(',')[0] ?? req.headers.get('x-real-ip') ?? 'desconocida').trim()
}

/**
 * Límite compartido entre instancias para las rutas públicas que escriben en la base (solicitudes,
 * registro, portal). Primero aplica el límite en memoria (frena ráfagas sin tocar la base) y luego
 * cuenta los intentos recientes en AuditLog (entity 'Limite', entityId = huella SHA-256 de la clave,
 * nunca la IP en claro, y siempre en la bitácora de la empresa principal para que cambiar de /e/<slug> no reinicie el conteo; usa el índice (entity, entityId) existente). Si la base falla, deja pasar:
 * el límite en memoria sigue activo y el formulario no se cae por un error del contador.
 */
export async function sharedRateLimit(
  key: string,
  max: number,
  windowMs: number,
): Promise<{ ok: true } | { ok: false; retryAfterSec: number }> {
  const local = rateLimit(key, max, windowMs)
  if (!local.ok) return local
  try {
    const { basePrisma: prisma } = await import('@/lib/db')
    const { createHash } = await import('node:crypto')
    const entityId = createHash('sha256').update(key).digest('hex').slice(0, 32)
    const since = new Date(Date.now() - windowMs)
    const recent = await prisma.auditLog.findMany({
      where: { entity: 'Limite', entityId, createdAt: { gte: since } },
      select: { createdAt: true },
      orderBy: { createdAt: 'asc' },
      take: max,
    })
    if (recent.length >= max) {
      const unlockAt = recent[0].createdAt.getTime() + windowMs
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((unlockAt - Date.now()) / 1000)) }
    }
    await prisma.auditLog.create({ data: { action: 'SOLICITUD_PUBLICA', entity: 'Limite', entityId, details: { tipo: key.split(':')[0] } } })
  } catch (e) {
    console.error('No se pudo aplicar el límite compartido', e)
  }
  return { ok: true }
}
