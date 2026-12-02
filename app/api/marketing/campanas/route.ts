import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { nextCode, optDate, optText, parseBody, reqText, serverError, withCodeRetry } from '@/lib/api'
import { CAMPAIGN_CHANNELS, CAMPAIGN_TYPES } from '@/lib/catalogs'

export const dynamic = 'force-dynamic'

const schema = z
  .object({
    name: reqText('El nombre', 120, 3),
    channel: z.enum(CAMPAIGN_CHANNELS, { error: 'Seleccione el canal.' }),
    type: z.enum(CAMPAIGN_TYPES, { error: 'Seleccione el tipo.' }),
    startDate: optDate('Fecha de inicio'),
    endDate: optDate('Fecha de fin'),
    objective: optText(300),
    investment: z.coerce
      .number({ error: 'La inversión debe ser un número.' })
      .min(0, { message: 'La inversión no puede ser negativa.' })
      .max(1_000_000_000, { message: 'Inversión demasiado alta.' })
      .default(0),
    // Código del enlace (?c=) con el que se atribuyen solicitudes y cotizaciones a la campaña, p. ej. LANZA-CS360.
    codigoEnlace: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,20}$/, { message: 'El código del enlace lleva de 3 a 20 letras, números o guiones.' }).optional().or(z.literal('').transform(() => undefined)),
  })
  .superRefine((d, ctx) => {
    if (!d.startDate) ctx.addIssue({ code: 'custom', message: 'La fecha de inicio es obligatoria.', path: ['startDate'] })
    if (d.startDate && d.endDate && d.endDate < d.startDate)
      ctx.addIssue({ code: 'custom', message: 'La fecha de fin no puede ser anterior a la de inicio.', path: ['endDate'] })
  })

/** Registra una campaña (marketing.manage). Los resultados (alcance, clics, ventas) se registran después con datos reales. */
export async function POST(req: Request) {
  const g = await apiGuard('marketing.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    if (d.codigoEnlace) {
      const clash = await prisma.campaign.findFirst({ where: { OR: [{ utmCampaign: d.codigoEnlace }, { code: d.codigoEnlace }] }, select: { code: true } })
      if (clash) return NextResponse.json({ error: `El código ${d.codigoEnlace} ya lo usa la campaña ${clash.code}.` }, { status: 409 })
    }
    const created = await withCodeRetry(async () => {
      const codes = await prisma.campaign.findMany({ select: { code: true } })
      const code = nextCode(codes.map((c) => c.code), 'CMP-', 2)
      return prisma.campaign.create({
        data: {
          code, name: d.name, channel: d.channel, type: d.type, startDate: d.startDate as Date, endDate: d.endDate ?? null,
          objective: d.objective ?? null, investment: d.investment, utmCampaign: d.codigoEnlace ?? null,
          measurementNote: d.codigoEnlace ? `Medición automática con el enlace ?c=${d.codigoEnlace}.` : 'Resultados pendientes de registrar.', sourceFile: 'crm',
        },
        select: { id: true, code: true },
      })
    })
    await audit(g.user, 'CREAR_CAMPANA', 'Campaign', created.id, { codigo: created.code, nombre: d.name, inversion: d.investment, codigoEnlace: d.codigoEnlace ?? null })
    return NextResponse.json({ message: `Campaña ${created.code} registrada.` }, { status: 201 })
  } catch (e) {
    return serverError('Error registrando campaña', e)
  }
}
