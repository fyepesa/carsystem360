// Contraseñas: cambio por el usuario, enlace de un solo uso y recuperación por correo.
// - El enlace guarda en VerificationToken (esquema public) solo la huella SHA-256; el valor real va únicamente en el enlace.
// - En la dirección viaja después de «#», así no queda en los registros del servidor ni en la cabecera Referer.
// - Cambiar la contraseña cierra las demás sesiones: el token de sesión lleva la huella de la contraseña (passwordStamp).
import { createHash, randomBytes } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { z } from 'zod'
import { isLockedDemo } from '@/lib/demo'
import { deliverEmail } from '@/lib/email'
import { claveEmail } from '@/lib/email-templates'
import { appUrl } from '@/lib/marketing'
import { PRINCIPAL, PRINCIPAL_ID, basePrisma, clientForSchema, runAsCompany, tenantById, type Tenant } from '@/lib/plataforma/tenancy'

const sha = (s: string) => createHash('sha256').update(s).digest('hex')

/** bcrypt solo usa los primeros 72 bytes: una contraseña más larga daría una falsa sensación de seguridad. */
export const newPassword = z
  .string({ error: 'La contraseña es obligatoria.' })
  .min(8, { message: 'La contraseña debe tener al menos 8 caracteres.' })
  .refine((v) => Buffer.byteLength(v) <= 72, { message: 'La contraseña es demasiado larga (máximo 72 caracteres).' })

export const hashPassword = (v: string) => bcrypt.hash(v, 10)

/** Huella corta de la contraseña guardada. Cambia con cada contraseña y no permite deducirla. */
export const passwordStamp = (hash?: string | null) => sha(`sesion:${hash ?? ''}`).slice(0, 16)

export const RECOVERY_MINUTES = 60
export const ADMIN_LINK_HOURS = 24

const identifier = (companyId: string, userId: string) => `clave:${companyId}:${userId}`

/** Crea un enlace de un solo uso para definir la contraseña. */
export async function createResetLink(companyId: string, userId: string, minutes: number): Promise<string> {
  const token = randomBytes(32).toString('base64url')
  await basePrisma.verificationToken.deleteMany({ where: { identifier: { startsWith: 'clave:' }, expires: { lt: new Date() } } })
  await basePrisma.verificationToken.create({ data: { identifier: identifier(companyId, userId), token: sha(token), expires: new Date(Date.now() + minutes * 60_000) } })
  return `${appUrl()}/restablecer#${token}`
}

/** Anula los enlaces pendientes de un usuario. */
export async function revokeResetLinks(companyId: string, userId: string): Promise<void> {
  await basePrisma.verificationToken.deleteMany({ where: { identifier: identifier(companyId, userId) } })
}

async function activeCompany(t: Tenant): Promise<boolean> {
  if (t.companyId === PRINCIPAL_ID) return true
  return (await basePrisma.company.findUnique({ where: { id: t.companyId }, select: { status: true } }))?.status === 'APROBADA'
}

export async function sendResetEmail(user: { name: string | null; email: string }, link: string, validity: string, byAdmin: boolean): Promise<boolean> {
  const msg = claveEmail({ para: user.email, nombre: user.name ?? '', enlace: link, vigencia: validity, porAdministrador: byAdmin })
  // El remitente es la plataforma. El registro del envío no guarda el enlace.
  const status = await runAsCompany(PRINCIPAL, () =>
    deliverEmail('cuenta.restablecer_clave', 'clave', msg, { para: user.email, asunto: msg.asunto, mensaje: msg.texto, html: msg.html, enlace: link }))
  return status === 'ENVIADO'
}

/** Recuperación pedida desde el inicio de sesión. No informa si el correo existe. */
export async function requestRecovery(rawEmail: string): Promise<void> {
  const email = rawEmail.trim().toLowerCase()
  if (isLockedDemo(email)) return
  const dir = await basePrisma.userDirectory.findUnique({ where: { email } })
  const tenant = dir ? await tenantById(dir.companyId) : PRINCIPAL
  if (!tenant || !(await activeCompany(tenant))) return
  const db = clientForSchema(tenant.schema)
  const user = await db.user.findUnique({ where: { email }, select: { id: true, name: true, email: true, active: true, deletedAt: true } })
  if (!user?.active || user.deletedAt) return
  const link = await createResetLink(tenant.companyId, user.id, RECOVERY_MINUTES)
  const sent = await sendResetEmail(user, link, `${RECOVERY_MINUTES} minutos`, false)
  await db.auditLog.create({ data: { userId: user.id, userName: user.name ?? user.email, action: 'SOLICITAR_CLAVE', entity: 'User', entityId: user.id, details: { correoEnviado: sent } } })
}

/** Define la contraseña con el enlace. Devuelve false si el enlace no existe, venció o ya se usó. */
export async function resetWithToken(token: string, password: string): Promise<boolean> {
  const row = await basePrisma.verificationToken.findUnique({ where: { token: sha(token) } })
  const [kind, companyId, userId] = row?.identifier.split(':') ?? []
  if (!row || kind !== 'clave' || !companyId || !userId || row.expires <= new Date()) return false
  const tenant = await tenantById(companyId)
  if (!tenant || !(await activeCompany(tenant))) return false
  const db = clientForSchema(tenant.schema)
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, name: true, email: true, active: true, deletedAt: true } })
  if (!user?.active || user.deletedAt || isLockedDemo(user.email)) return false
  const hash = await hashPassword(password)
  // Solo una petición logra borrar la fila: el enlace sirve una vez aunque lleguen dos al tiempo.
  if ((await basePrisma.verificationToken.deleteMany({ where: { token: row.token } })).count !== 1) return false
  await db.$transaction([
    db.user.update({ where: { id: user.id }, data: { password: hash } }),
    db.auditLog.create({ data: { userId: user.id, userName: user.name ?? user.email, action: 'RESTABLECER_CLAVE', entity: 'User', entityId: user.id } }),
  ])
  await revokeResetLinks(companyId, userId)
  return true
}
