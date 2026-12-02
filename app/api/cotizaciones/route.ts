import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, nextCode, optDate, optText, parseBody, serverError, withCodeRetry } from '@/lib/api'
import { computeLines, itemsSchema } from '@/lib/pricing'
import { customerInScope, ownEmployeeCode } from '@/lib/scope'
import { QUOTATION_CHANNELS } from '@/lib/catalogs'
import { minMarginPct, quoteValidityDays } from '@/lib/settings'
import { hasPermission } from '@/lib/rbac'

export const dynamic = 'force-dynamic'

const schema = z.object({
  customerId: optText(40),
  channel: z.enum(QUOTATION_CHANNELS, { error: 'Seleccione el canal.' }),
  validUntil: optDate('Válida hasta'),
  vehicleText: optText(200),
  requestText: optText(400),
  notes: optText(400),
  items: itemsSchema,
})

/** Crea una cotización con líneas (quotes.create). El asesor queda asignado con su código. */
export async function POST(req: Request) {
  const g = await apiGuard('quotes.create')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    if (d.customerId) {
      const c = await customerInScope(g.user, d.customerId)
      if (!c) return badRequest('El cliente no existe o no está en su cartera.')
    }
    const advisorCode = await ownEmployeeCode(g.user)
    const computed = await computeLines(prisma, d.items, {
      mode: 'sale', withTax: true, allowDiscount: hasPermission(g.user.role, 'quotes.approve_discount'), minMarginPct: await minMarginPct(),
    })
    if ('error' in computed) return badRequest(computed.error)
    // Sin fecha explícita, la vigencia sale del parámetro del sistema cotizaciones.vigencia_dias.
    const validUntil = d.validUntil ?? new Date(Date.now() + (await quoteValidityDays()) * 86_400_000)

    const created = await withCodeRetry(async () => {
      const codes = await prisma.quotation.findMany({ select: { number: true } })
      const number = nextCode(codes.map((c) => c.number), 'COT-', 4)
      return prisma.quotation.create({
        data: {
          number, date: new Date(), customerId: d.customerId ?? null, advisorCode, createdById: g.user.id,
          channel: d.channel, status: 'COTIZADA', validUntil,
          vehicleText: d.vehicleText ?? null, requestText: d.requestText ?? null, notes: d.notes ?? null,
          subtotal: computed.subtotal, discount: computed.discount, tax: computed.tax, total: computed.total, sourceFile: 'crm',
          items: { create: computed.lines.map((l) => ({ productId: l.productId, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, discountPct: l.discountPct, lineTotal: l.lineTotal })) },
          history: { create: { toStatus: 'COTIZADA', note: 'Cotización creada', userId: g.user.id, userName: g.user.name } },
        },
        select: { id: true, number: true },
      })
    })
    await audit(g.user, 'CREAR_COTIZACION', 'Quotation', created.id, { numero: created.number, total: computed.total, items: d.items.length })
    return NextResponse.json({ message: `Cotización ${created.number} creada.` }, { status: 201 })
  } catch (e) {
    return serverError('Error creando cotización', e)
  }
}
