import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'
import { ownEmployeeCode } from '@/lib/scope'
import { deliverEmail, emailProvider } from '@/lib/email'
import { respuestaAsesorEmail } from '@/lib/email-templates'
import { draftViolations, setTag, tagValue } from '@/lib/ai-inbox-rules'

export const dynamic = 'force-dynamic'

const schema = z.object({
  mensaje: z.string({ error: 'Escriba la respuesta.' }).trim().min(20, { message: 'La respuesta es muy corta (mínimo 20 caracteres).' }).max(1500),
  urgencia: z.enum(['ALTA', 'MEDIA', 'BAJA']).optional(),
})

/**
 * El asesor confirma (y puede editar) la respuesta. Solo entonces se envía al cliente por correo (Resend o Make).
 * Queda registrada la hora de primera respuesta, el asesor y si el texto final difiere del borrador de la IA.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('comms.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const i = await prisma.interaction.findUnique({
      where: { id },
      select: {
        id: true, code: true, status: true, occurredAt: true, advisorCode: true, tags: true, channel: true, firstResponseMinutes: true,
        customer: { select: { id: true, name: true, email: true } }, product: { select: { sku: true, name: true } },
      },
    })
    if (!i) return badRequest('La solicitud no existe.', 404)
    if (i.status !== 'ABIERTA') return badRequest('La solicitud ya fue respondida.', 409)
    const myCode = await ownEmployeeCode(g.user)
    if (g.user.role === 'ASESOR' && i.advisorCode && i.advisorCode !== myCode) return badRequest('La solicitud está asignada a otro asesor.', 403)
    if (!i.customer?.email) return badRequest('El cliente no tiene correo registrado: responda por su canal y registre la interacción.', 409)

    const ia = await prisma.integrationEvent.findFirst({
      where: { provider: 'ia', reference: i.code }, orderBy: { createdAt: 'desc' }, select: { payload: true },
    })
    const draft = (ia?.payload as { borrador?: string } | null)?.borrador ?? null
    const editado = draft ? draft.trim() !== d.mensaje : null
    const now = new Date()
    const minutes = Math.max(0, Math.round((now.getTime() - i.occurredAt.getTime()) / 60_000))

    const asunto = `Carsystem 360 · Respuesta a su solicitud ${i.code}`
    const envio = await deliverEmail('respuesta.asesor', i.code,
      respuestaAsesorEmail({ solicitud: i.code, para: i.customer.email, cliente: i.customer.name, mensaje: d.mensaje, asunto }),
      {
        solicitud: i.code, para: i.customer.email, cliente: i.customer.name, canal: i.channel,
        sku: i.product?.sku ?? null, producto: i.product?.name ?? null, mensaje: d.mensaje, asunto,
      },
    )
    const via = emailProvider() === 'resend' ? 'Resend' : 'Make'
    if (envio === 'ERROR') return badRequest(`No se pudo enviar el correo (${via} no lo aceptó). Intente de nuevo.`, 502)

    const urgencia = d.urgencia ?? tagValue(i.tags, 'urgencia')
    await prisma.$transaction([
      prisma.interaction.update({
        where: { id },
        data: {
          status: 'CERRADA', advisorCode: i.advisorCode ?? myCode, firstResponseMinutes: i.firstResponseMinutes ?? minutes,
          result: `Respondida por asesor${draft ? (editado ? ' (borrador IA editado)' : ' (borrador IA sin cambios)') : ''}${envio === 'NO_CONFIGURADO' ? ' · correo no configurado' : ''}`,
          tags: urgencia ? setTag(i.tags, 'urgencia', urgencia) : i.tags,
        },
      }),
      prisma.lead.updateMany({ where: { customerId: i.customer.id, productSku: i.product?.sku ?? undefined, status: 'NUEVO' }, data: { status: 'CONTACTADO' } }),
    ])
    await audit(g.user, 'RESPONDER_SOLICITUD', 'Interaction', id, {
      codigo: i.code, urgencia, minutosRespuesta: minutes, borradorIA: draft !== null, editado, correo: envio,
      alertasTextoFinal: draftViolations(d.mensaje),
    })
    return NextResponse.json({
      message: envio === 'ENVIADO' ? `Respuesta enviada a ${i.customer.email}.` : 'Respuesta registrada. El correo no está configurado (falta RESEND_API_KEY o MAKE_WEBHOOK_URL).',
    })
  } catch (e) {
    return serverError('Error respondiendo solicitud', e)
  }
}
