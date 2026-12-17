// Avisos de la plataforma multiempresa: al administrador principal (campana + correo) y al solicitante (correo).
import type { Company } from '@prisma/client'
import { basePrisma, PRINCIPAL, runAsCompany } from '@/lib/plataforma/tenancy'
import { deliverEmail } from '@/lib/email'
import { avisoInternoEmail, respuestaAsesorEmail } from '@/lib/email-templates'
import { appUrl } from '@/lib/marketing'

type Estado = 'RADICADA' | 'APROBADA' | 'RECHAZADA' | 'EN_CORRECCION' | 'SUSPENDIDA' | 'REACTIVADA'

const tipo = (c: Pick<Company, 'kind' | 'personType'>) =>
  `${c.kind === 'EMPRESA' ? 'Empresa' : 'Comercio electrónico'} (persona ${c.personType === 'NATURAL' ? 'natural' : 'jurídica'})`

/** Campana y correo a los administradores de la empresa principal (administradores de la plataforma). */
export async function avisarAdministradores(c: Company, correccion = false): Promise<void> {
  const admins = await basePrisma.user.findMany({ where: { roleCode: 'ADMIN', active: true, deletedAt: null }, select: { id: true, email: true } })
  if (!admins.length) return
  const link = `/admin/usuarios?vista=empresas&empresa=${encodeURIComponent(c.id)}`
  const title = correccion ? `Corrección radicada: ${c.code}` : `Nueva empresa por aprobar: ${c.code}`
  const message = `${c.tradeName || c.legalName} · ${tipo(c)} · ${c.documentType} ${c.documentNumber}`
  await basePrisma.notification.createMany({ data: admins.map((a) => ({ userId: a.id, type: 'EMPRESA', title, message, link })) })
  await runAsCompany(PRINCIPAL, () =>
    deliverEmail(
      'plataforma.empresa_radicada',
      c.code,
      avisoInternoEmail({
        para: admins.map((a) => a.email),
        asunto: title,
        mensaje: `${message}\n\nRevise los documentos y apruebe o rechace la solicitud.`,
        enlace: `${appUrl()}${link}`,
        boton: 'Revisar la solicitud',
      }),
      { empresa: c.code, tipo: c.kind },
    ),
  )
}

/** Correo al solicitante con el estado de su solicitud. */
export async function avisarSolicitante(c: Company, estado: Estado, extra?: { motivo?: string; enlace?: string }): Promise<void> {
  const nombre = c.adminName.split(' ')[0]
  const empresa = c.tradeName || c.legalName
  const textos: Record<Estado, { asunto: string; cuerpo: string }> = {
    RADICADA: {
      asunto: `Recibimos la solicitud ${c.code} de ${empresa}`,
      cuerpo: `Recibimos la solicitud de registro de ${empresa} con el radicado ${c.code}.\n\nEl administrador de la plataforma revisará los datos y los documentos. Le escribiremos cuando la apruebe; mientras tanto no es posible ingresar.`,
    },
    APROBADA: {
      asunto: `${empresa} ya puede ingresar a CarSystem360`,
      cuerpo: `Su solicitud ${c.code} fue aprobada.\n\nIngrese en ${appUrl()}/login con el correo ${c.adminEmail} y la contraseña que eligió en el registro. Desde Usuarios y Roles puede crear las cuentas de su equipo.`,
    },
    RECHAZADA: {
      asunto: `Solicitud ${c.code}: no fue aprobada`,
      cuerpo: `Revisamos la solicitud ${c.code} de ${empresa} y no fue aprobada.\n\nMotivo: ${extra?.motivo ?? 'no indicado'}.\n\nPuede registrarse de nuevo con la información corregida.`,
    },
    EN_CORRECCION: {
      asunto: `Solicitud ${c.code}: necesitamos una corrección`,
      cuerpo: `Para aprobar la solicitud ${c.code} de ${empresa} necesitamos que corrija lo siguiente:\n\n${extra?.motivo ?? ''}\n\nSuba los documentos corregidos en este enlace (vence en 72 horas): ${extra?.enlace ?? ''}`,
    },
    SUSPENDIDA: {
      asunto: `${empresa}: acceso suspendido`,
      cuerpo: `El acceso de ${empresa} a CarSystem360 fue suspendido.\n\nMotivo: ${extra?.motivo ?? 'no indicado'}.\n\nSus datos se conservan. Escríbanos para reactivarlo.`,
    },
    REACTIVADA: {
      asunto: `${empresa}: acceso reactivado`,
      cuerpo: `El acceso de ${empresa} a CarSystem360 fue reactivado. Ya puede ingresar en ${appUrl()}/login.`,
    },
  }
  const t = textos[estado]
  const mensaje = `Hola ${nombre}:\n\n${t.cuerpo}`
  await runAsCompany(PRINCIPAL, () =>
    deliverEmail(
      `plataforma.empresa_${estado.toLowerCase()}`,
      c.code,
      respuestaAsesorEmail({ solicitud: c.code, para: c.adminEmail, cliente: c.adminName, mensaje, asunto: t.asunto }),
      { empresa: c.code, estado },
    ),
  )
}
