import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api'
import { deliverEmail } from '@/lib/email'
import { respuestaAsesorEmail } from '@/lib/email-templates'
import { withConsent } from '@/lib/email-marketing-rules'
import { fechaLegal } from '@/lib/habeas'
import { customerInScope } from '@/lib/scope'
import { recordConsent, reporteTitular, suprimirTitular } from '@/lib/privacidad'
import {
  ABIERTAS, DIAS_REQUERIR_COMPLETAR, PLAZOS, addBusinessDays, claseDe, fechaDesistimiento, vencimiento,
  type EstadoSolicitud, type TipoSolicitud,
} from '@/lib/privacidad-rules'

export const dynamic = 'force-dynamic'

const si = z.enum(['SI', 'NO']).optional()
const schema = z.discriminatedUnion('accion', [
  z.object({ accion: z.literal('verificar'), nota: reqText('Cómo se verificó la identidad', 300, 5), customerId: optText(40) }),
  z.object({ accion: z.literal('incompleta'), mensaje: reqText('Lo que falta', 1000, 10) }),
  z.object({ accion: z.literal('completa'), nota: optText(300) }),
  z.object({ accion: z.literal('prorrogar'), motivo: reqText('El motivo de la prórroga', 600, 10) }),
  z.object({
    accion: z.literal('responder'),
    respuesta: reqText('La respuesta', 4000, 20),
    adjuntarDatos: si,
    finalidades: z.enum(['SEGUIMIENTO', 'PROMOCIONES', 'AMBAS']).optional(),
    confirmarSupresion: si,
    nombre: optText(120), telefono: optText(30), correo: z.string().trim().toLowerCase().email({ message: 'Correo inválido.' }).max(120).optional(),
    ciudad: optText(60), direccion: optText(200), documento: optText(20),
  }),
  z.object({ accion: z.literal('desistir') }),
])

/** Gestiona una solicitud de titular: verificar identidad, pedir información, prorrogar, responder o cerrar por desistimiento. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('pqr.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  const by = { id: g.user.id, name: g.user.name ?? null }

  try {
    const r = await prisma.habeasRequest.findUnique({ where: { id } })
    if (!r) return badRequest('La solicitud no existe.', 404)
    // Responder puede entregar, cambiar o suprimir los datos del cliente: el asesor solo actúa sobre su cartera.
    if (r.customerId && !(await customerInScope(g.user, r.customerId))) return badRequest('El cliente de esta solicitud no está en su cartera. La gestiona Coordinación o el Administrador.', 403)
    const tipo = r.type as TipoSolicitud
    const clase = claseDe(tipo)
    const abierta = ABIERTAS.includes(r.status as EstadoSolicitud)
    if (!abierta) return badRequest('La solicitud ya está cerrada.', 409)
    const now = new Date()
    const notify = async (asunto: string, mensaje: string, evento: string) =>
      r.email
        ? deliverEmail(evento, r.code, respuestaAsesorEmail({ solicitud: r.code, para: r.email, cliente: r.requesterName, mensaje, asunto }), { para: r.email, asunto, mensaje })
        : 'NO_CONFIGURADO'
    const saludo = `Hola ${r.requesterName.split(' ')[0]}:`

    switch (d.accion) {
      case 'verificar': {
        let customerId = r.customerId
        if (d.customerId) {
          const c = await customerInScope(g.user, d.customerId)
          if (!c) return badRequest('El cliente seleccionado no existe.', 404)
          customerId = c.id
        }
        await prisma.habeasRequest.update({ where: { id }, data: { identityVerified: true, identityNote: d.nota, customerId, responsibleId: r.responsibleId ?? by.id, responsibleName: r.responsibleName ?? by.name } })
        await audit(g.user, 'VERIFICAR_TITULAR', 'HabeasRequest', id, { codigo: r.code, clienteVinculado: Boolean(customerId) })
        return NextResponse.json({ message: `Identidad verificada en ${r.code}.` })
      }

      case 'incompleta': {
        if (clase !== 'RECLAMO') return badRequest('Solo un reclamo se puede devolver por incompleto (art. 15 de la Ley 1581).')
        if (r.status === 'INCOMPLETA') return badRequest('Ya se pidió información al titular.', 409)
        const limite = addBusinessDays(r.receivedAt, DIAS_REQUERIR_COMPLETAR)
        const tarde = now > limite
        await prisma.habeasRequest.update({ where: { id }, data: { status: 'INCOMPLETA', incompleteAt: now, dueAt: null } })
        const desiste = fechaLegal(fechaDesistimiento(now))
        const correo = await notify(`Radicado ${r.code}: necesitamos más información`, `${saludo}\n\nPara tramitar su reclamo ${r.code} necesitamos lo siguiente:\n\n${d.mensaje}\n\nCuando nos lo envíe, el plazo de respuesta empezará a contar de nuevo. Si no lo recibimos antes del ${desiste}, entenderemos que desistió del reclamo (art. 15 de la Ley 1581 de 2012).`, 'habeas.requerimiento')
        await audit(g.user, 'REQUERIR_TITULAR', 'HabeasRequest', id, { codigo: r.code, fueraDeTermino: tarde })
        return NextResponse.json({ message: `${r.code} queda en espera de información del titular.${tarde ? ' Atención: el requerimiento se hizo después de los 5 días hábiles que da la ley.' : ''}${correo === 'ENVIADO' ? ' Se le envió el correo.' : ' Comuníquelo por teléfono: no se envió correo.'}` })
      }

      case 'completa': {
        if (r.status !== 'INCOMPLETA') return badRequest('La solicitud no está esperando información.', 409)
        const dueAt = vencimiento(tipo, now)
        await prisma.habeasRequest.update({ where: { id }, data: { status: 'RECIBIDA', termStartAt: now, dueAt, incompleteAt: null, identityNote: d.nota ? `${r.identityNote ? `${r.identityNote} · ` : ''}${d.nota}` : r.identityNote } })
        await audit(g.user, 'COMPLETAR_HABEAS', 'HabeasRequest', id, { codigo: r.code })
        return NextResponse.json({ message: `${r.code} completo. Nuevo vencimiento: ${fechaLegal(dueAt)}.` })
      }

      case 'prorrogar': {
        if (r.extendedAt) return badRequest('La ley permite una sola prórroga.', 409)
        if (r.status === 'INCOMPLETA' || !r.dueAt) return badRequest('No se puede prorrogar mientras se espera información del titular.', 409)
        if (now > r.dueAt) return badRequest('El plazo ya venció: la prórroga debe informarse antes del vencimiento.', 409)
        const dueAt = vencimiento(tipo, r.termStartAt, true)
        await prisma.habeasRequest.update({ where: { id }, data: { status: 'PRORROGADA', extendedAt: now, extensionReason: d.motivo, dueAt } })
        const dias = PLAZOS[clase].prorroga
        const correo = await notify(`Radicado ${r.code}: ampliación del plazo`, `${saludo}\n\nNecesitamos hasta ${dias} días hábiles más para responder su ${clase === 'CONSULTA' ? 'consulta' : 'reclamo'} ${r.code}, por este motivo:\n\n${d.motivo}\n\nLe responderemos a más tardar el ${fechaLegal(dueAt)}.`, 'habeas.prorroga')
        await audit(g.user, 'PRORROGAR_HABEAS', 'HabeasRequest', id, { codigo: r.code, vence: dueAt.toISOString() })
        return NextResponse.json({ message: `${r.code} prorrogada hasta el ${fechaLegal(dueAt)}.${correo === 'ENVIADO' ? ' Se avisó al titular por correo.' : ' Avise al titular por teléfono: no se envió correo.'}` })
      }

      case 'desistir': {
        if (r.status !== 'INCOMPLETA' || !r.incompleteAt) return badRequest('Solo se cierra por desistimiento un reclamo que espera información.', 409)
        const limite = fechaDesistimiento(r.incompleteAt)
        if (now < limite) return badRequest(`Aún no han pasado 2 meses desde el requerimiento. Podrá cerrarlo desde el ${fechaLegal(limite)}.`, 409)
        await prisma.habeasRequest.update({ where: { id }, data: { status: 'DESISTIDA', respondedAt: now, actionTaken: 'Desistimiento tácito (2 meses sin respuesta del titular)' } })
        await audit(g.user, 'DESISTIR_HABEAS', 'HabeasRequest', id, { codigo: r.code })
        return NextResponse.json({ message: `${r.code} cerrada por desistimiento.` })
      }

      case 'responder': {
        if (r.status === 'INCOMPLETA') return badRequest('El reclamo espera información del titular. Márquelo como completo antes de responder.', 409)
        const tocaDatos = tipo !== 'INFRACCION'
        if (tocaDatos && !r.identityVerified) return badRequest('Verifique primero la identidad del solicitante: la respuesta entrega o modifica datos personales.', 409)
        if (['ACTUALIZACION', 'RECTIFICACION', 'SUPRESION', 'REVOCATORIA'].includes(tipo) && !r.customerId) {
          return badRequest('Vincule la solicitud a un cliente (al verificar la identidad) para poder aplicar el cambio. Si no es cliente, responda que no tenemos datos suyos como consulta.', 409)
        }
        let accion = 'Respuesta enviada'
        let anexo = ''
        if ((tipo === 'CONSULTA' || tipo === 'PRUEBA') && r.customerId && d.adjuntarDatos !== 'NO') {
          anexo = (await reporteTitular(r.customerId)) ?? ''
          accion = 'Se entregó el reporte de datos y autorizaciones'
        }
        if (tipo === 'SUPRESION' && d.confirmarSupresion !== 'SI') return badRequest('Confirme la supresión: es una acción que no se puede deshacer.')

        const resultado = await prisma.$transaction(async (tx) => {
          const customerId = r.customerId!
          if (tipo === 'ACTUALIZACION' || tipo === 'RECTIFICACION') {
            const data = {
              ...(d.nombre ? { name: d.nombre } : {}), ...(d.telefono ? { phone: d.telefono } : {}), ...(d.correo ? { email: d.correo } : {}),
              ...(d.ciudad ? { city: d.ciudad } : {}), ...(d.direccion ? { address: d.direccion } : {}), ...(d.documento ? { documentNumber: d.documento } : {}),
            }
            const campos = Object.keys(data)
            if (campos.length) {
              await tx.customer.update({ where: { id: customerId }, data })
              accion = `Datos actualizados: ${campos.join(', ')}`
            } else {
              accion = 'Respuesta sin cambios en los datos'
            }
          }
          if (tipo === 'REVOCATORIA') {
            const lista = d.finalidades === 'AMBAS' || !d.finalidades ? (['SEGUIMIENTO', 'PROMOCIONES'] as const) : [d.finalidades]
            const c = await tx.customer.findUniqueOrThrow({ where: { id: customerId }, select: { commPreferences: true } })
            let prefs = c.commPreferences
            for (const p of lista) {
              prefs = withConsent(prefs, p === 'SEGUIMIENTO' ? 'seguimiento' : 'promociones', 'retirado', `solicitud ${r.code}`)
              await recordConsent(tx, { customerId, purpose: p, status: 'REVOCADA', channel: 'Solicitud de titular', evidence: `Radicado ${r.code}`, recordedBy: by, requestId: id })
            }
            await tx.customer.update({ where: { id: customerId }, data: { commPreferences: prefs } })
            accion = `Autorización revocada: ${lista.map((p) => (p === 'SEGUIMIENTO' ? 'seguimiento comercial' : 'promociones')).join(' y ')}`
          }
          let supresion: Awaited<ReturnType<typeof suprimirTitular>> | null = null
          if (tipo === 'SUPRESION') {
            supresion = await suprimirTitular(tx, customerId, { requestId: id, by })
            accion = supresion.modo === 'ANONIMIZAR' ? 'Datos suprimidos (anonimizados)' : 'Datos bloqueados por deber legal de conservación'
          }
          await tx.habeasRequest.update({
            where: { id },
            data: { status: 'RESPONDIDA', response: d.respuesta, respondedAt: now, actionTaken: supresion ? `${accion}. ${supresion.detalle}` : accion, responsibleId: by.id, responsibleName: by.name },
          })
          return supresion
        })

        const extra = resultado ? `\n\n${resultado.detalle}` : ''
        const mensaje = `${saludo}\n\n${d.respuesta}${extra}${anexo ? `\n\n${anexo}` : ''}\n\nSi no está conforme con esta respuesta, puede acudir a la Superintendencia de Industria y Comercio (www.sic.gov.co).`
        const correo = await notify(`Respuesta a su radicado ${r.code}`, mensaje, 'habeas.respuesta')
        const aTiempo = r.dueAt ? now <= r.dueAt : true
        await audit(g.user, 'RESPONDER_HABEAS', 'HabeasRequest', id, { codigo: r.code, tipo, accion, aTiempo })
        return NextResponse.json({
          message: `${r.code} respondida${aTiempo ? '' : ' fuera de término'}. ${accion}.${correo === 'ENVIADO' ? ' Respuesta enviada por correo.' : ' No se envió correo: entregue la respuesta por el canal del titular.'}`,
        })
      }
    }
  } catch (e) {
    return serverError('Error gestionando solicitud de datos personales', e)
  }
}

