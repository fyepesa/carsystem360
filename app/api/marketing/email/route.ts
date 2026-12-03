import { NextResponse } from 'next/server'
import { z } from 'zod'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'
import { hasPermission } from '@/lib/rbac'
import { MAX_POR_ENVIO, sendCampaign, sendTest } from '@/lib/email-marketing'
import { emailProvider, explainResendError, usingTestSender } from '@/lib/email'
import { describeSegment, unknownVars } from '@/lib/email-marketing-rules'
import { RFM_SEGMENTS } from '@/lib/marketing-rules'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const schema = z.object({
  accion: z.enum(['prueba', 'enviar']),
  asunto: z.string().trim().min(5, { message: 'El asunto debe tener al menos 5 caracteres.' }).max(120, { message: 'Asunto de máximo 120 caracteres.' }),
  mensaje: z.string().trim().min(20, { message: 'El mensaje debe tener al menos 20 caracteres.' }).max(3000, { message: 'Mensaje de máximo 3.000 caracteres.' }),
  tipo: z.enum(['TODOS', 'TALLER', 'PARTICULAR']).default('TODOS'),
  rfm: z.enum(['TODOS', 'Sin compras', ...RFM_SEGMENTS]).default('TODOS'),
  ciudad: z.string().trim().max(60).optional(),
  // El envío real exige confirmar el número de destinatarios que vio el usuario.
  confirmados: z.number().int().min(0).optional(),
})

/** Envío de prueba (al correo del usuario) o envío real a los clientes autorizados del segmento. */
export async function POST(req: Request) {
  const g = await apiGuard('marketing.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  const raras = unknownVars(`${d.asunto} ${d.mensaje}`)
  if (raras.length) return badRequest(`Variables desconocidas: ${raras.map((v) => `{${v}}`).join(', ')}. Use {nombre}, {oferta}, {descuento}, {codigo}, {hasta} o {enlace}.`)
  if (d.rfm !== 'TODOS' && !hasPermission(g.user.role, 'marketing.rfm')) return badRequest('El filtro por cartera RFM es solo para gerencia.', 403)
  const usuario = { id: g.user.id, name: g.user.name, email: g.user.email }
  try {
    if (d.accion === 'prueba') {
      const { status: estado, detalle } = await sendTest({ asunto: d.asunto, mensaje: d.mensaje, usuario })
      await audit(g.user, 'EMAIL_PRUEBA', 'Campaign', undefined, { asunto: d.asunto, estado, detalle: detalle ?? null })
      if (estado === 'NO_CONFIGURADO') return badRequest('El envío de correos no está configurado (falta RESEND_API_KEY o MAKE_WEBHOOK_URL).', 503)
      if (estado === 'ERROR') {
        if (emailProvider() === 'make') return badRequest('Make no aceptó el correo de prueba. Intente de nuevo.', 502)
        if (usingTestSender() && !detalle) return badRequest('Resend no aceptó el correo. Con el remitente de prueba solo se puede enviar al correo dueño de la cuenta de Resend; para enviar a otros, verifique un dominio propio.', 502)
        return badRequest(explainResendError(detalle), 502)
      }
      return NextResponse.json({ message: `Correo de prueba enviado a ${g.user.email}. Revise también la carpeta de spam.` })
    }
    const filtro = { tipo: d.tipo, rfm: d.rfm, ciudad: d.ciudad }
    const r = await sendCampaign({ asunto: d.asunto, mensaje: d.mensaje, filtro, usuario })
    if (d.confirmados !== undefined && Math.min(d.confirmados, MAX_POR_ENVIO) < r.enviados + r.errores + r.noConfigurado) {
      // No debería pasar (la lista solo crece si alguien autoriza mientras tanto); se deja constancia.
      console.warn('E-mail marketing: se enviaron más correos de los confirmados', d.confirmados, r)
    }
    await audit(g.user, 'EMAIL_MARKETING_ENVIO', 'Campaign', r.campana || undefined, { ...r, asunto: d.asunto, segmento: describeSegment(filtro) })
    if (!r.campana) return badRequest(r.destinatarios ? 'Hoy ya se alcanzó el límite diario de correos. Intente mañana o súbalo en el límite diario.' : 'No hay clientes autorizados en ese segmento.', 409)
    const partes = [`Envío ${r.campana}: ${r.enviados} correo(s) aceptados por ${emailProvider() === 'resend' ? 'Resend' : 'Make'}`]
    if (r.errores) partes.push(`${r.errores} con error${usingTestSender() ? ' (el remitente de prueba de Resend solo entrega al correo de la cuenta)' : ''}`)
    if (r.noConfigurado) partes.push(`${r.noConfigurado} sin enviar porque falta RESEND_API_KEY o MAKE_WEBHOOK_URL`)
    if (r.omitidosPorCupo) partes.push(`${r.omitidosPorCupo} quedan para otro día por el límite diario`)
    return NextResponse.json({ message: `${partes.join(', ')}.`, ...r })
  } catch (e) {
    return serverError('Error en el envío de e-mail marketing', e)
  }
}
