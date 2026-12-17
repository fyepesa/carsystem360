import { NextResponse } from 'next/server'
import { z } from 'zod'
import { apiPlatformGuard } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'
import { basePrisma, forgetCompanyCache } from '@/lib/plataforma/tenancy'
import { ProvisionError, provisionCompany } from '@/lib/plataforma/aprovisionar'
import { newUploadToken } from '@/lib/plataforma/registro'
import { avisarSolicitante } from '@/lib/plataforma/avisos'
import { MODULES, sanitizeModules } from '@/lib/rbac'
import { appUrl } from '@/lib/marketing'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const schema = z.object({
  accion: z.enum(['aprobar', 'corregir', 'rechazar', 'suspender', 'reactivar', 'modulos', 'documento']),
  motivo: z.string().trim().max(1000).optional(),
  modulos: z.array(z.string().max(30)).max(MODULES.length).optional(),
  documentoId: z.string().max(40).optional(),
  documentoEstado: z.enum(['VALIDO', 'RECHAZADO', 'PENDIENTE']).optional(),
})

/** Acciones del administrador de la plataforma sobre una solicitud o empresa. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiPlatformGuard()
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const { accion, motivo } = body.data
  const reviewer = { id: g.user.id, name: g.user.name }

  try {
    const c = await basePrisma.company.findUnique({ where: { id } })
    if (!c || c.isPrincipal) return badRequest('Empresa no encontrada.', 404)
    const needReason = ['corregir', 'rechazar', 'suspender'].includes(accion)
    if (needReason && (!motivo || motivo.length < 5)) return badRequest('Escriba el motivo (lo recibirá el solicitante por correo).')
    const event = (action: string, details?: Record<string, unknown>) => ({ create: { action, userId: reviewer.id, userName: reviewer.name, details: { motivo, ...details } } })

    switch (accion) {
      case 'aprobar': {
        const modules = sanitizeModules(body.data.modulos ?? c.modules)
        const done = await provisionCompany(c.id, reviewer, modules)
        await avisarSolicitante(done, 'APROBADA').catch((e) => console.error('Aviso de aprobación', e))
        return NextResponse.json({ message: `${c.code} aprobada. Se creó su espacio de datos y el usuario administrador ${c.adminEmail}.` })
      }
      case 'corregir': {
        if (c.status !== 'PENDIENTE') return badRequest('Solo se pide corrección de solicitudes pendientes.')
        const { token, hash, expires } = newUploadToken()
        const updated = await basePrisma.company.update({
          where: { id },
          data: { status: 'EN_CORRECCION', statusReason: motivo, uploadTokenHash: hash, uploadTokenExpires: expires, reviewedAt: new Date(), reviewedById: reviewer.id, reviewedByName: reviewer.name, events: event('PEDIR_CORRECCION') },
        })
        const enlace = `${appUrl()}/registro-empresa?solicitud=${encodeURIComponent(id)}&clave=${encodeURIComponent(token)}`
        await avisarSolicitante(updated, 'EN_CORRECCION', { motivo, enlace }).catch((e) => console.error('Aviso de corrección', e))
        return NextResponse.json({ message: `Se pidió la corrección a ${c.adminEmail}. El enlace para subir documentos vence en 72 horas.` })
      }
      case 'rechazar': {
        if (!['PENDIENTE', 'EN_CORRECCION'].includes(c.status)) return badRequest('Solo se rechazan solicitudes sin aprobar.')
        const updated = await basePrisma.company.update({
          where: { id },
          data: { status: 'RECHAZADA', statusReason: motivo, adminPasswordHash: null, uploadTokenHash: null, reviewedAt: new Date(), reviewedById: reviewer.id, reviewedByName: reviewer.name, events: event('RECHAZAR') },
        })
        // Los documentos de una solicitud rechazada no se necesitan: se eliminan (minimización de datos, Ley 1581).
        await basePrisma.companyDocument.deleteMany({ where: { companyId: id } })
        await avisarSolicitante(updated, 'RECHAZADA', { motivo }).catch((e) => console.error('Aviso de rechazo', e))
        return NextResponse.json({ message: `${c.code} rechazada. Se avisó a ${c.adminEmail} y se eliminaron sus documentos.` })
      }
      case 'suspender': {
        if (c.status !== 'APROBADA') return badRequest('Solo se suspenden empresas aprobadas.')
        const updated = await basePrisma.company.update({ where: { id }, data: { status: 'SUSPENDIDA', statusReason: motivo, events: event('SUSPENDER') } })
        forgetCompanyCache()
        await avisarSolicitante(updated, 'SUSPENDIDA', { motivo }).catch((e) => console.error('Aviso de suspensión', e))
        return NextResponse.json({ message: `${c.code} suspendida: sus usuarios ya no pueden ingresar. Los datos se conservan.` })
      }
      case 'reactivar': {
        if (c.status !== 'SUSPENDIDA') return badRequest('Solo se reactivan empresas suspendidas.')
        const updated = await basePrisma.company.update({ where: { id }, data: { status: 'APROBADA', statusReason: null, events: event('REACTIVAR') } })
        forgetCompanyCache()
        await avisarSolicitante(updated, 'REACTIVADA').catch((e) => console.error('Aviso de reactivación', e))
        return NextResponse.json({ message: `${c.code} reactivada.` })
      }
      case 'modulos': {
        const modules = sanitizeModules(body.data.modulos)
        await basePrisma.company.update({ where: { id }, data: { modules, events: event('CAMBIAR_MODULOS', { antes: c.modules, despues: modules }) } })
        return NextResponse.json({ message: `Módulos de ${c.code} guardados (${modules.length}). Aplican desde la próxima página que abran sus usuarios.` })
      }
      case 'documento': {
        const { documentoId, documentoEstado } = body.data
        if (!documentoId || !documentoEstado) return badRequest('Indique el documento y su estado.')
        const r = await basePrisma.companyDocument.updateMany({ where: { id: documentoId, companyId: id }, data: { status: documentoEstado, note: motivo ?? null, reviewedAt: new Date() } })
        if (!r.count) return badRequest('Documento no encontrado.', 404)
        await basePrisma.companyEvent.create({ data: { companyId: id, action: 'REVISAR_DOCUMENTO', userId: reviewer.id, userName: reviewer.name, details: { documentoId, estado: documentoEstado, motivo } } })
        return NextResponse.json({ message: 'Documento actualizado.' })
      }
    }
  } catch (e) {
    if (e instanceof ProvisionError) return badRequest(e.message, 409)
    return serverError('Error en la gestión de la empresa', e)
  }
}
