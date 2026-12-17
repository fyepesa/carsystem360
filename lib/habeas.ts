// Radicación de consultas y reclamos de titulares (Ley 1581 de 2012, arts. 14 y 15): desde el formulario
// público de /privacidad o registrados por el personal en PQR → Habeas data.
import { prisma } from '@/lib/db'
import { createWithSerial } from '@/lib/consecutivos'
import { deliverEmail } from '@/lib/email'
import { respuestaAsesorEmail } from '@/lib/email-templates'
import { hasPermission, ROLE_CODES } from '@/lib/rbac'
import { publicBase } from '@/lib/marketing'
import { TIPOS_SOLICITUD, claseDe, vencimiento, type TipoSolicitud } from '@/lib/privacidad-rules'

export interface NuevaSolicitud {
  tipo: TipoSolicitud
  nombre: string
  tipoDocumento: string
  documento: string
  correo?: string | null
  telefono?: string | null
  relacion: string
  descripcion: string
  canal: string
  customerId?: string | null
}

const fechaCO = new Intl.DateTimeFormat('es-CO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Bogota' })
export const fechaLegal = (d: Date) => fechaCO.format(d)

/** Busca el cliente por documento o correo. Solo sugiere el vínculo: la identidad la verifica el personal. */
async function matchCustomer(documento: string, correo?: string | null): Promise<string | null> {
  const doc = documento.replace(/[^0-9A-Za-z]/g, '')
  const or = [
    ...(doc ? [{ documentNumber: doc }, { documentNumber: documento.trim() }] : []),
    ...(correo ? [{ email: { equals: correo.trim(), mode: 'insensitive' as const } }] : []),
  ]
  if (!or.length) return null
  const found = await prisma.customer.findMany({ where: { deletedAt: null, OR: or }, select: { id: true }, take: 2 })
  return found.length === 1 ? found[0].id : null
}

export async function radicarSolicitud(s: NuevaSolicitud, by?: { id: string; name: string | null } | null) {
  const receivedAt = new Date()
  const customerId = s.customerId ?? (await matchCustomer(s.documento, s.correo))
  const dueAt = vencimiento(s.tipo, receivedAt)
  const created = await createWithSerial('habeas', (code, tx) =>
    tx.habeasRequest.create({
      data: {
        code, type: s.tipo, status: 'RECIBIDA', channel: s.canal, customerId, requesterName: s.nombre, documentType: s.tipoDocumento,
        documentNumber: s.documento.trim(), email: s.correo?.trim().toLowerCase() || null, phone: s.telefono?.trim() || null, relation: s.relacion,
        description: s.descripcion, receivedAt, termStartAt: receivedAt, dueAt, responsibleId: by?.id ?? null, responsibleName: by?.name ?? null,
      },
      select: { id: true, code: true },
    }),
  )
  const clase = claseDe(s.tipo) === 'CONSULTA' ? 'consulta' : 'reclamo'

  // Aviso en la campana a quienes gestionan PQR (nunca debe tumbar la radicación).
  try {
    const roles = ROLE_CODES.filter((r) => r !== 'CLIENTE' && hasPermission(r, 'pqr.manage'))
    const users = await prisma.user.findMany({ where: { roleCode: { in: roles }, active: true, deletedAt: null }, select: { id: true } })
    if (users.length) {
      await prisma.notification.createMany({
        data: users.map((u) => ({
          userId: u.id, type: 'HABEAS', title: `Datos personales: ${created.code}`,
          message: `${TIPOS_SOLICITUD[s.tipo]}. Vence el ${fechaLegal(dueAt)}.`, link: '/admin/pqr?vista=habeas',
        })),
      })
    }
  } catch (e) {
    console.error('No se pudo avisar la solicitud de datos personales', e)
  }

  // Acuse de recibo al titular con el radicado y la fecha máxima de respuesta.
  let correo: string | null = null
  if (s.correo) {
    const mensaje = [
      `Hola ${s.nombre.split(' ')[0]}:`,
      `Recibimos su ${clase} sobre datos personales con el radicado ${created.code}.`,
      `Tipo: ${TIPOS_SOLICITUD[s.tipo]}.`,
      `Le responderemos a más tardar el ${fechaLegal(dueAt)} (plazo de la Ley 1581 de 2012). Si necesitamos más tiempo o información, se lo diremos antes de esa fecha.`,
      `Política de tratamiento de datos: ${await publicBase()}/privacidad`,
    ].join('\n\n')
    correo = await deliverEmail('habeas.acuse', created.code, respuestaAsesorEmail({ solicitud: created.code, para: s.correo, cliente: s.nombre, mensaje, asunto: `Radicado ${created.code}: su ${clase} de datos personales` }), { para: s.correo, asunto: `Radicado ${created.code}`, mensaje })
  }
  return { ...created, dueAt, customerId, correo }
}
