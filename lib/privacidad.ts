// Protección de datos personales (Ley 1581 de 2012) con acceso a la base: registro de autorizaciones,
// datos del responsable para la política, reporte de los datos de un titular y supresión.
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { getEmpresa } from '@/lib/contabilidad/config'
import { getSetting } from '@/lib/settings'
import { POLITICA_VERSION, PROPOSITOS, ESTADOS_AUTORIZACION, estadoVigente, modoSupresion, type EstadoConsentimiento, type Proposito } from '@/lib/privacidad-rules'
import { MANUAL_TASK_WHERE } from '@/lib/filtros'
import { releaseEmail } from '@/lib/plataforma/directorio'

type Db = Prisma.TransactionClient | typeof prisma

export interface NuevaAutorizacion {
  customerId: string
  purpose: Proposito
  status: EstadoConsentimiento
  channel: string
  evidence?: string | null
  ip?: string | null
  userAgent?: string | null
  recordedBy?: { id?: string | null; name?: string | null } | null
  requestId?: string | null
}

/** Agrega una fila al historial de autorizaciones con la versión vigente de la política. */
export async function recordConsent(db: Db, a: NuevaAutorizacion): Promise<void> {
  await db.dataConsent.create({
    data: {
      customerId: a.customerId, purpose: a.purpose, status: a.status, policyVersion: POLITICA_VERSION, channel: a.channel.slice(0, 60),
      evidence: a.evidence?.slice(0, 300) ?? null, ip: a.ip?.slice(0, 64) ?? null, userAgent: a.userAgent?.slice(0, 200) ?? null,
      recordedById: a.recordedBy?.id ?? null, recordedByName: a.recordedBy?.name?.slice(0, 120) ?? null, requestId: a.requestId ?? null,
    },
  })
}

/** Igual que recordConsent, pero nunca lanza error (para flujos públicos donde el registro no debe tumbar la operación). */
export async function recordConsentSafe(db: Db, a: NuevaAutorizacion): Promise<void> {
  try {
    await recordConsent(db, a)
  } catch (e) {
    console.error('No se pudo registrar la autorización de datos', e)
  }
}

export function requestMeta(req: Request): { ip: string | null; userAgent: string | null } {
  const fwd = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  return { ip: fwd || req.headers.get('x-real-ip') || null, userAgent: req.headers.get('user-agent') }
}

// ───────────── Responsable del tratamiento ─────────────

export interface Responsable {
  razonSocial: string
  nit: string | null
  direccion: string | null
  ciudad: string | null
  correo: string | null
  telefono: string | null
  /** Datos que la política debe mostrar (Decreto 1377, art. 13) y aún no están configurados. */
  faltantes: string[]
}

/** Datos del responsable: los del emisor de facturación (Contabilidad) y, si faltan, los generales de la empresa. */
export async function responsable(): Promise<Responsable> {
  const [{ data: e, configured }, nombre, ciudad, correoDatos] = await Promise.all([
    getEmpresa().catch(() => ({ data: null, configured: false })),
    getSetting('empresa.nombre', 'Carsystem Repuestos S.A.S.'),
    getSetting('empresa.ciudad', 'Medellín'),
    getSetting('privacidad.correo', ''),
  ])
  const r: Responsable = {
    razonSocial: configured && e ? e.razonSocial : nombre,
    nit: configured && e ? `${e.nit}-${e.dv}` : null,
    direccion: configured && e?.direccion ? e.direccion : null,
    ciudad: configured && e?.municipio ? e.municipio : ciudad,
    correo: correoDatos.trim() || (configured && e?.email ? e.email : null),
    telefono: configured && e?.telefono ? e.telefono : null,
    faltantes: [],
  }
  if (!r.nit) r.faltantes.push('NIT')
  if (!r.direccion) r.faltantes.push('dirección')
  if (!r.correo) r.faltantes.push('correo para solicitudes de datos')
  if (!r.telefono) r.faltantes.push('teléfono')
  return r
}

// ───────────── Datos de un titular (respuesta a consultas) ─────────────

const fecha = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : '—')

/** Reporte en texto de los datos personales que la empresa tiene de un cliente y sus autorizaciones. */
export async function reporteTitular(customerId: string): Promise<string | null> {
  const c = await prisma.customer.findUnique({
    where: { id: customerId },
    select: {
      code: true, name: true, type: true, documentType: true, documentNumber: true, contactName: true, phone: true, email: true,
      city: true, zone: true, address: true, preferredChannel: true, acquisitionChannel: true, registeredAt: true, createdAt: true,
      vehicles: { select: { make: true, model: true, year: true, plate: true } },
      consents: { orderBy: { createdAt: 'asc' }, select: { purpose: true, status: true, channel: true, policyVersion: true, createdAt: true, evidence: true } },
      _count: { select: { quotations: true, orders: true, interactions: true, requests: true, notes: true } },
      portalUser: { select: { email: true, lastLoginAt: true } },
    },
  })
  if (!c) return null
  const vigente = estadoVigente(c.consents)
  const lineas = [
    `Datos personales registrados de ${c.name} (${c.code})`,
    '',
    'Identificación y contacto',
    `- Nombre: ${c.name}`,
    `- Tipo: ${c.type === 'TALLER' ? 'Taller (empresa)' : 'Particular'}`,
    `- Documento: ${c.documentType ?? '—'} ${c.documentNumber ?? ''}`.trim(),
    `- Persona de contacto: ${c.contactName ?? '—'}`,
    `- Teléfono: ${c.phone ?? '—'}`,
    `- Correo: ${c.email ?? '—'}`,
    `- Ciudad / zona / dirección: ${[c.city, c.zone, c.address].filter(Boolean).join(' · ') || '—'}`,
    `- Canal preferido: ${c.preferredChannel ?? '—'} · Cómo nos conoció: ${c.acquisitionChannel ?? '—'}`,
    `- Registrado desde: ${fecha(c.registeredAt ?? c.createdAt)}`,
    c.portalUser ? `- Cuenta en el portal: ${c.portalUser.email} (último ingreso ${fecha(c.portalUser.lastLoginAt)})` : '- Cuenta en el portal: no tiene',
    '',
    'Vehículos',
    ...(c.vehicles.length ? c.vehicles.map((v) => `- ${[v.make, v.model, v.year, v.plate].filter(Boolean).join(' ')}`) : ['- Ninguno']),
    '',
    'Historial comercial (cantidad de registros)',
    `- Cotizaciones: ${c._count.quotations} · Pedidos: ${c._count.orders} · Interacciones: ${c._count.interactions} · PQR: ${c._count.requests} · Notas internas: ${c._count.notes}`,
    '',
    'Autorizaciones vigentes',
    ...(Object.keys(PROPOSITOS) as Proposito[]).map((p) => `- ${PROPOSITOS[p]}: ${vigente[p] ? ESTADOS_AUTORIZACION[vigente[p]!] : 'sin registro'}`),
    '',
    'Historial de autorizaciones',
    ...(c.consents.length
      ? c.consents.map((x) => `- ${fecha(x.createdAt)} · ${PROPOSITOS[x.purpose as Proposito] ?? x.purpose}: ${ESTADOS_AUTORIZACION[x.status as EstadoConsentimiento] ?? x.status} · ${x.channel} · política ${x.policyVersion}${x.evidence ? ` · ${x.evidence}` : ''}`)
      : ['- Sin registros']),
  ]
  return lineas.join('\n')
}

// ───────────── Supresión ─────────────

export interface ResultadoSupresion {
  modo: 'ANONIMIZAR' | 'BLOQUEAR'
  detalle: string
}

/**
 * Suprime los datos de un cliente dentro de una transacción.
 * - Sin pedidos, facturas ni pagos: anonimiza los datos de contacto, borra vehículos y notas, desactiva la cuenta
 *   del portal y marca el cliente como eliminado.
 * - Con soportes contables: no se pueden borrar (deber legal de conservación); se revocan todas las finalidades
 *   no obligatorias, se desactiva el cliente y se deja constancia.
 */
export async function suprimirTitular(
  tx: Prisma.TransactionClient, customerId: string, ctx: { requestId: string; by: { id: string; name: string | null } },
): Promise<ResultadoSupresion> {
  const c = await tx.customer.findUnique({
    where: { id: customerId },
    select: { id: true, code: true, _count: { select: { orders: true } }, thirdParty: { select: { _count: { select: { salesInvoices: true } } } } },
  })
  if (!c) throw new Error('Cliente no encontrado.')
  const pagos = await tx.payment.count({ where: { order: { customerId } } })
  const modo = modoSupresion({ pedidos: c._count.orders, facturas: c.thirdParty?._count.salesInvoices ?? 0, pagos })
  const revocar = async (purpose: Proposito) =>
    recordConsent(tx, { customerId, purpose, status: 'REVOCADA', channel: 'Solicitud de titular', evidence: 'Supresión solicitada por el titular', recordedBy: ctx.by, requestId: ctx.requestId })

  if (modo === 'BLOQUEAR') {
    await tx.customer.update({
      where: { id: customerId },
      data: { active: false, commPreferences: 'Seguimiento comercial: retirado (supresión); Promociones por correo: retirado (supresión)' },
    })
    for (const p of ['SEGUIMIENTO', 'PROMOCIONES'] as Proposito[]) await revocar(p)
    await tx.user.updateMany({ where: { customerId }, data: { active: false } })
    return {
      modo,
      detalle: `El cliente tiene ${c._count.orders} pedido(s) y documentos contables que la ley obliga a conservar 10 años. Se bloqueó para usos comerciales, se revocaron seguimiento y promociones y se desactivó el acceso al portal. Los datos se eliminarán al vencer el término legal.`,
    }
  }

  const anon = `Titular suprimido ${c.code}`
  await tx.customerVehicle.deleteMany({ where: { customerId } })
  await tx.customerNote.deleteMany({ where: { customerId } })
  await tx.interaction.updateMany({ where: { customerId }, data: { notes: null, result: null } })
  // El texto de los seguimientos lo escribe el equipo y puede traer datos personales.
  await tx.followUpTask.updateMany({ where: { customerId, ...MANUAL_TASK_WHERE }, data: { title: 'Seguimiento', description: null } })
  await tx.lead.updateMany({ where: { customerId }, data: { name: anon, phone: null, email: null, message: null, vehicle: null } })
  await tx.customer.update({
    where: { id: customerId },
    data: {
      name: anon, contactName: null, contactRole: null, phone: null, email: null, address: null, zone: null, documentType: null, documentNumber: null,
      specialty: null, commPreferences: null, dataConsent: 'No', active: false, deletedAt: new Date(),
    },
  })
  const portal = await tx.user.findFirst({ where: { customerId }, select: { id: true, email: true } })
  if (portal) {
    await releaseEmail(portal.email)
    await tx.session.deleteMany({ where: { userId: portal.id } })
    await tx.user.update({ where: { id: portal.id }, data: { name: anon, email: `suprimido-${portal.id}@invalid.local`, phone: null, password: null, active: false, deletedAt: new Date() } })
  }
  for (const p of ['TRATAMIENTO', 'SEGUIMIENTO', 'PROMOCIONES'] as Proposito[]) await revocar(p)
  return { modo, detalle: 'Se eliminaron nombre, documento, teléfono, correo, dirección, vehículos y notas; se cerró la cuenta del portal. Solo queda un registro anónimo para estadística.' }
}
