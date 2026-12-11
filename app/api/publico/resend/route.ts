import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { EVENTOS, finalidadPorEvento, verifySvix, type ResendEvent } from '@/lib/resend-webhook'
import { withConsent } from '@/lib/email-marketing-rules'
import { recordConsentSafe } from '@/lib/privacidad'

export const dynamic = 'force-dynamic'

/**
 * Webhook de Resend: entregas, rebotes, quejas (spam) y retrasos de cada correo.
 * Se cruza con el envío por el id del mensaje y queda en IntegrationEvent (provider 'email'), con la misma
 * referencia del envío (CMP-…, COT-…), así se ve en las métricas de E-mail marketing.
 * Si el cliente marca una promoción o un recordatorio como spam, se le retira esa autorización (Ley 1581).
 */
export async function POST(req: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET?.trim()
  if (!secret) return NextResponse.json({ error: 'Webhook no configurado.' }, { status: 503 })
  const raw = await req.text()
  const svixId = req.headers.get('svix-id')
  const ok = verifySvix(secret, { id: svixId, timestamp: req.headers.get('svix-timestamp'), signature: req.headers.get('svix-signature') }, raw)
  if (!ok) return NextResponse.json({ error: 'Firma inválida.' }, { status: 401 })

  let ev: ResendEvent
  try {
    ev = JSON.parse(raw) as ResendEvent
  } catch {
    return NextResponse.json({ error: 'JSON inválido.' }, { status: 400 })
  }
  const tipo = EVENTOS[ev.type]
  const emailId = ev.data?.email_id
  // Eventos que no se usan (enviado, abierto, clic de Resend…): se aceptan para que Resend no reintente.
  if (!tipo || !emailId) return NextResponse.json({ ok: true, ignorado: ev.type })

  try {
    // Resend reintenta con el mismo svix-id: se registra una sola vez.
    const dup = await prisma.integrationEvent.findFirst({ where: { provider: 'email', payload: { path: ['svix'], equals: svixId ?? '' } }, select: { id: true } })
    if (dup) return NextResponse.json({ ok: true, duplicado: true })

    const envio = await prisma.integrationEvent.findFirst({
      where: { provider: 'resend', payload: { path: ['id'], equals: emailId } },
      select: { eventType: true, reference: true, payload: true },
    })
    const cliente = (envio?.payload as { cliente?: string | null } | null)?.cliente ?? null
    await prisma.integrationEvent.create({
      data: {
        provider: 'email', eventType: tipo, status: 'OK', reference: envio?.reference ?? null,
        payload: {
          svix: svixId, id: emailId, origen: envio?.eventType ?? null, cliente,
          rebote: ev.data?.bounce ? { tipo: ev.data.bounce.type ?? null, subtipo: ev.data.bounce.subType ?? null } : null,
        },
      },
    })

    // Queja por spam: se retira la autorización de esa finalidad.
    const finalidad = tipo === 'email.queja' ? finalidadPorEvento(envio?.eventType) : null
    if (finalidad && cliente) {
      const c = await prisma.customer.findUnique({ where: { id: cliente }, select: { commPreferences: true } })
      if (c) {
        const fecha = new Date().toISOString().slice(0, 10)
        await prisma.customer.update({ where: { id: cliente }, data: { commPreferences: withConsent(c.commPreferences, finalidad, 'retirado', `marcó el correo como spam ${fecha}`) } })
        await recordConsentSafe(prisma, { customerId: cliente, purpose: finalidad === 'promociones' ? 'PROMOCIONES' : 'SEGUIMIENTO', status: 'REVOCADA', channel: 'Queja por spam', evidence: `Correo marcado como spam${envio?.reference ? ` (${envio.reference})` : ''}`, recordedBy: { name: 'Sistema (correo)' } })
        await prisma.auditLog.create({ data: { userName: 'Sistema (correo)', action: finalidad === 'promociones' ? 'BAJA_PROMOCIONES' : 'BAJA_SEGUIMIENTO', entity: 'Customer', entityId: cliente, details: { motivo: 'queja por spam', envio: envio?.reference ?? null } } })
      }
    }
    return NextResponse.json({ ok: true })
  } catch (e) {
    console.error('Error procesando el webhook de Resend', e)
    // 500: Resend reintentará más tarde.
    return NextResponse.json({ error: 'Error interno.' }, { status: 500 })
  }
}
