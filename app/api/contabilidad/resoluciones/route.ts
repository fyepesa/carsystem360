import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, reqText, serverError } from '@/lib/api'

export const dynamic = 'force-dynamic'

const ymd = (label: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, `${label}: fecha inválida.`)
const schema = z.object({
  documentKind: z.enum(['FACTURA', 'DOCUMENTO_SOPORTE'], { error: 'Tipo de documento inválido.' }),
  resolutionNumber: reqText('El número de resolución', 40, 4),
  prefix: z.string().trim().regex(/^[A-Z0-9]{0,4}$/, 'El prefijo tiene hasta 4 letras o números en mayúscula.'),
  rangeFrom: z.coerce.number().int().min(1),
  rangeTo: z.coerce.number().int().min(1),
  validFrom: ymd('Vigente desde'),
  validTo: ymd('Vigente hasta'),
  environment: z.enum(['PRUEBAS', 'PRODUCCION']).default('PRUEBAS'),
  technicalKey: z.string().trim().max(200).optional(),
})

/** Registra una resolución de numeración de la DIAN (accounting.manage). */
export async function POST(req: Request) {
  const g = await apiGuard('accounting.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  if (d.rangeTo < d.rangeFrom) return badRequest('El rango final debe ser mayor o igual al inicial.')
  if (d.validTo < d.validFrom) return badRequest('La fecha final de vigencia debe ser posterior a la inicial.')
  try {
    const overlap = await prisma.salesInvoice.findFirst({ where: { prefix: d.prefix, number: { gte: d.rangeFrom, lte: d.rangeTo } }, select: { fullNumber: true } })
    if (overlap) return badRequest(`El rango se cruza con la factura ya emitida ${overlap.fullNumber}.`, 409)
    const r = await prisma.invoiceResolution.create({
      data: {
        documentKind: d.documentKind, resolutionNumber: d.resolutionNumber, prefix: d.prefix, rangeFrom: d.rangeFrom, rangeTo: d.rangeTo, nextNumber: d.rangeFrom,
        validFrom: new Date(`${d.validFrom}T00:00:00-05:00`), validTo: new Date(`${d.validTo}T23:59:59-05:00`), environment: d.environment, technicalKey: d.technicalKey || null,
      },
    })
    await audit(g.user, 'CREAR_RESOLUCION', 'InvoiceResolution', r.id, { resolucion: r.resolutionNumber, prefijo: r.prefix, desde: r.rangeFrom, hasta: r.rangeTo, ambiente: r.environment })
    return NextResponse.json({ message: `Resolución ${r.resolutionNumber} registrada (${r.prefix}${r.rangeFrom} a ${r.prefix}${r.rangeTo}).` }, { status: 201 })
  } catch (e) {
    return serverError('Error creando resolución', e)
  }
}
