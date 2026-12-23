import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, editText, parseBody, reqText, serverError } from '@/lib/api'
import { CAMPAIGN_CHANNELS, CAMPAIGN_TYPES } from '@/lib/catalogs'
import { EMAIL_CHANNEL } from '@/lib/email-marketing'
import { editDate, resultCount } from '@/lib/marketing-forms'

export const dynamic = 'force-dynamic'

// Campo ausente = no se toca; vacío = se borra.
const schema = z.object({
  name: reqText('El nombre', 120, 3).optional(),
  channel: z.enum(CAMPAIGN_CHANNELS, { error: 'Seleccione el canal.' }).optional(),
  type: z.enum(CAMPAIGN_TYPES, { error: 'Seleccione el tipo.' }).optional(),
  startDate: editDate('Fecha de inicio'),
  endDate: editDate('Fecha de fin'),
  objective: editText(300),
  investment: z.coerce.number({ error: 'La inversión debe ser un número.' }).min(0, { message: 'La inversión no puede ser negativa.' }).max(1_000_000_000, { message: 'Inversión demasiado alta.' }).optional(),
  codigoEnlace: z.string().trim().toUpperCase().regex(/^([A-Z0-9-]{3,20})?$/, { message: 'El código del enlace lleva de 3 a 20 letras, números o guiones.' }).optional(),
  reach: resultCount('El alcance'),
  clicks: resultCount('Los clics'),
  contactsRegistered: resultCount('Los contactos'),
})

/**
 * Edita una campaña y registra los resultados que da la plataforma (marketing.manage).
 * Las ventas y cotizaciones atribuidas no se editan: salen de los pedidos. El código del enlace no cambia una vez
 * asignado, porque los enlaces ya compartidos dejarían de sumar a la campaña.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('marketing.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const { codigoEnlace, startDate, ...d } = body.data

  try {
    const c = await prisma.campaign.findUnique({ where: { id }, select: { code: true, name: true, channel: true, type: true, startDate: true, endDate: true, objective: true, investment: true, utmCampaign: true, reach: true, clicks: true, contactsRegistered: true } })
    if (!c) return badRequest('La campaña no existe.', 404)
    if (startDate === null) return badRequest('La fecha de inicio es obligatoria.')
    const start = startDate ?? c.startDate
    const end = d.endDate === undefined ? c.endDate : d.endDate
    if (end && end < start) return badRequest('La fecha de fin no puede ser anterior a la de inicio.')
    if (c.channel === EMAIL_CHANNEL && (d.channel || d.type || d.clicks !== undefined)) return badRequest('En una campaña de correo, el canal, el tipo y los clics los lleva el sistema.')
    let link: string | undefined
    if (codigoEnlace && codigoEnlace !== c.utmCampaign) {
      if (c.utmCampaign) return badRequest(`El código ${c.utmCampaign} ya está en uso en enlaces compartidos y no se puede cambiar.`, 409)
      const clash = await prisma.campaign.findFirst({ where: { id: { not: id }, OR: [{ utmCampaign: codigoEnlace }, { code: codigoEnlace }] }, select: { code: true } })
      if (clash) return badRequest(`El código ${codigoEnlace} ya lo usa la campaña ${clash.code}.`, 409)
      link = codigoEnlace
    }
    const data = { ...d, ...(startDate ? { startDate } : {}), ...(link ? { utmCampaign: link } : {}) }
    await prisma.campaign.update({ where: { id }, data })
    const before = Object.fromEntries(Object.keys(data).map((k) => [k, c[k as keyof typeof c] ?? null]))
    await audit(g.user, 'EDITAR_CAMPANA', 'Campaign', id, JSON.parse(JSON.stringify({ codigo: c.code, anterior: before, nuevo: data })))
    return NextResponse.json({ message: `Campaña ${c.code} actualizada.` })
  } catch (e) {
    return serverError('Error editando campaña', e)
  }
}
