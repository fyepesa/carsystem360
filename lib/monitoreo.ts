// Monitoreo de errores del servidor y de los respaldos: registro en la bitácora (AuditLog), avisos por
// correo (Resend) y en la campana de los administradores. Sin servicios externos nuevos ni tablas nuevas.
import { prisma } from '@/lib/db'
import { deliverEmail } from '@/lib/email'
import { parseRecipients } from '@/lib/email-templates'
import { getSetting } from '@/lib/settings'
import {
  MAX_ERRORES_POR_MINUTO, RETENCION_ERRORES_DIAS, agruparErrores, correoAlertaErrores, firmaError, inicioRevision, sanitizarMensaje,
  type ErrorRegistrado, type GrupoError, type ReporteRespaldo,
} from '@/lib/monitoreo-rules'

/** Entidades de la bitácora que usa el monitoreo. */
export const ENT_ERROR = 'ErrorServidor'
export const ENT_MONITOREO = 'Monitoreo'
export const ENT_RESPALDO = 'Respaldo'

export interface ContextoError { ruta?: string | null; metodo?: string | null; digest?: string | null }

/**
 * Guarda un error del servidor en la bitácora (sin datos personales). Nunca lanza error: el registro
 * no debe tumbar la respuesta. Con más de MAX_ERRORES_POR_MINUTO en el último minuto deja de guardar.
 */
export async function registrarError(origen: string, error: unknown, ctx: ContextoError = {}): Promise<void> {
  try {
    const recientes = await prisma.auditLog.count({ where: { entity: ENT_ERROR, createdAt: { gte: new Date(Date.now() - 60_000) } } })
    if (recientes >= MAX_ERRORES_POR_MINUTO) return
    const mensaje = sanitizarMensaje(error)
    const origenLimpio = sanitizarMensaje(origen).slice(0, 120)
    await prisma.auditLog.create({
      data: {
        action: 'ERROR', entity: ENT_ERROR, entityId: firmaError(origenLimpio, mensaje),
        details: {
          origen: origenLimpio, mensaje,
          ruta: ctx.ruta ? ctx.ruta.split('?')[0].slice(0, 160) : null,
          metodo: ctx.metodo ?? null, digest: ctx.digest ?? null,
          version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
        },
      },
    })
  } catch (e) {
    console.error('No se pudo registrar el error en el monitoreo', e)
  }
}

type Detalle = { origen?: string; mensaje?: string; ruta?: string | null }

/** Errores registrados desde una fecha, listos para agrupar. */
export async function erroresDesde(desde: Date, limite = 2000): Promise<ErrorRegistrado[]> {
  const rows = await prisma.auditLog.findMany({
    where: { entity: ENT_ERROR, createdAt: { gte: desde } },
    orderBy: { createdAt: 'desc' }, take: limite,
    select: { entityId: true, details: true, createdAt: true },
  })
  return rows.map((r) => {
    const d = (r.details ?? {}) as Detalle
    return { firma: r.entityId ?? '', origen: d.origen ?? 'Desconocido', mensaje: d.mensaje ?? '', ruta: d.ruta ?? null, fecha: r.createdAt }
  })
}

/** Correos que reciben las alertas técnicas: parámetro correo.alertas, si no ALERTAS_EMAIL, si no EMAIL_INTERNO. */
export async function destinatariosAlertas(): Promise<string[]> {
  const v = await getSetting('correo.alertas', '')
  return parseRecipients(v || process.env.ALERTAS_EMAIL || process.env.EMAIL_INTERNO || '')
}

function urlApp(path: string): string {
  const base = process.env.APP_URL || process.env.NEXTAUTH_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'http://localhost:3000')
  return `${base.replace(/\/$/, '')}${path}`
}

/** Aviso en la campana de cada administrador activo. */
async function avisarAdmins(type: string, title: string, message: string, link: string): Promise<number> {
  const admins = await prisma.user.findMany({ where: { roleCode: 'ADMIN', active: true, deletedAt: null }, select: { id: true } })
  if (admins.length) await prisma.notification.createMany({ data: admins.map((u) => ({ userId: u.id, type, title, message, link })) })
  return admins.length
}

export interface ResultadoRevision { nuevos: number; grupos: number; correo: string; avisados: number; depurados: number }

/**
 * Revisión programada (cada hora): si hubo errores desde el último aviso, manda un correo y avisa en la
 * campana. Depura los errores de más de RETENCION_ERRORES_DIAS días.
 */
export async function revisarErrores(): Promise<ResultadoRevision> {
  const depurados = (await prisma.auditLog.deleteMany({
    where: { entity: ENT_ERROR, createdAt: { lt: new Date(Date.now() - RETENCION_ERRORES_DIAS * 86_400_000) } },
  })).count
  const ultimo = await prisma.auditLog.findFirst({ where: { entity: ENT_MONITOREO, action: 'ALERTA_ERRORES' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } })
  const errores = await erroresDesde(inicioRevision(ultimo?.createdAt ?? null))
  if (errores.length === 0) return { nuevos: 0, grupos: 0, correo: 'SIN_ERRORES', avisados: 0, depurados }

  const grupos = agruparErrores(errores)
  const enlace = urlApp('/admin/configuracion?vista=monitoreo')
  const { asunto, html, texto } = correoAlertaErrores(grupos, errores.length, enlace)
  const para = await destinatariosAlertas()
  const correo = await deliverEmail('alerta_errores', `errores-${errores[0].fecha.toISOString()}`, para.length ? { para, asunto, html, texto } : null, { asunto, texto })
  const avisados = await avisarAdmins('ERROR_SERVIDOR', asunto, grupos.slice(0, 3).map((g) => `${g.veces}× ${g.origen}`).join(' · '), '/admin/configuracion?vista=monitoreo')
  await prisma.auditLog.create({ data: { action: 'ALERTA_ERRORES', entity: ENT_MONITOREO, details: { errores: errores.length, grupos: grupos.length, correo, avisados } } })
  return { nuevos: errores.length, grupos: grupos.length, correo, avisados, depurados }
}

/** Registra el resultado del respaldo y simulacro de restauración que corre en GitHub Actions. */
export async function registrarRespaldo(r: ReporteRespaldo): Promise<{ correo: string }> {
  await prisma.auditLog.create({ data: { action: r.estado === 'OK' ? 'RESPALDO_OK' : 'RESPALDO_FALLIDO', entity: ENT_RESPALDO, details: { ...r } } })
  if (r.estado === 'OK') return { correo: 'NO_APLICA' }
  const asunto = 'CarSystem360: falló el respaldo o la prueba de restauración'
  const texto = `El respaldo diario no pasó la verificación.\n${r.detalle ?? ''}\n${r.ejecucion ? `Ejecución: ${r.ejecucion}` : ''}`
  const html = `<p>El respaldo diario <b>no pasó la verificación</b>.</p><p>${(r.detalle ?? '').replace(/[<>&]/g, '')}</p>${r.ejecucion ? `<p><a href="${r.ejecucion.replace(/"/g, '')}">Ver la ejecución en GitHub</a></p>` : ''}`
  const para = await destinatariosAlertas()
  const correo = await deliverEmail('alerta_respaldo', `respaldo-${Date.now()}`, para.length ? { para, asunto, html, texto } : null, { asunto, texto })
  await avisarAdmins('RESPALDO', asunto, r.detalle?.slice(0, 200) ?? 'Revise la ejecución en GitHub Actions.', '/admin/configuracion?vista=monitoreo')
  return { correo }
}

export interface PanelMonitoreo {
  grupos24h: GrupoError[]
  total24h: number
  total7d: number
  ultimoAviso: Date | null
  respaldos: { estado: string; fecha: Date; tablas?: number; filas?: number; tamanoBytes?: number; duracionSeg?: number; detalle?: string; ejecucion?: string }[]
  destinatarios: number
}

export async function panelMonitoreo(): Promise<PanelMonitoreo> {
  const ahora = Date.now()
  const [e24, total7d, aviso, resp, para] = await Promise.all([
    erroresDesde(new Date(ahora - 86_400_000)),
    prisma.auditLog.count({ where: { entity: ENT_ERROR, createdAt: { gte: new Date(ahora - 7 * 86_400_000) } } }),
    prisma.auditLog.findFirst({ where: { entity: ENT_MONITOREO, action: 'ALERTA_ERRORES' }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
    prisma.auditLog.findMany({ where: { entity: ENT_RESPALDO }, orderBy: { createdAt: 'desc' }, take: 10, select: { details: true, createdAt: true } }),
    destinatariosAlertas(),
  ])
  return {
    grupos24h: agruparErrores(e24), total24h: e24.length, total7d, ultimoAviso: aviso?.createdAt ?? null,
    respaldos: resp.map((r) => {
      const d = (r.details ?? {}) as unknown as Partial<ReporteRespaldo>
      return { ...d, estado: d.estado ?? 'FALLIDO', fecha: r.createdAt }
    }),
    destinatarios: para.length,
  }
}
