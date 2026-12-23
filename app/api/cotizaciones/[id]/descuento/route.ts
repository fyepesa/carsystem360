import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { apiGuard, audit, type CurrentUser } from '@/lib/authz'
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api'
import { notifyPermission, notifyUsers } from '@/lib/avisos-internos'
import { DISCOUNT_PREFIX, OPEN_QUOTE_STATUS } from '@/lib/filtros'
import { formatCOP } from '@/lib/format'
import { priceLine, round2 } from '@/lib/price-rules'
import { can } from '@/lib/rbac'
import { ownEmployeeCode } from '@/lib/scope'
import { discountFromTitle, discountTitle } from '@/lib/seguimiento'
import { minMarginPct } from '@/lib/settings'

export const dynamic = 'force-dynamic'

class DiscountError extends Error {}

const pct = z.coerce.number({ error: 'El descuento debe ser un número.' }).gt(0, { message: 'El descuento debe ser mayor que cero.' }).max(100, { message: 'El descuento no puede superar el 100 %.' }).transform(round2)
const requestSchema = z.object({ descuento: pct, motivo: reqText('El motivo', 300) })
const resolveSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('APROBAR'), descuento: pct.optional(), nota: optText(300) }),
  z.object({ decision: z.literal('RECHAZAR'), nota: reqText('El motivo del rechazo', 300) }),
], { error: 'Seleccione si aprueba o rechaza el descuento.' })

const openWhere = (id: string) => ({ id, deletedAt: null, isHistorical: false, status: { in: [...OPEN_QUOTE_STATUS] } }) satisfies Prisma.QuotationWhereInput
const pendingWhere = (quotationId: string) => ({ quotationId, status: 'PENDIENTE', title: { startsWith: DISCOUNT_PREFIX } }) satisfies Prisma.FollowUpTaskWhereInput

/** Bloquea la cotización abierta hasta el fin de la transacción: dos personas no la cambian a la vez. */
async function lockOpen(tx: Prisma.TransactionClient, id: string) {
  const r = await tx.quotation.updateMany({ where: openWhere(id), data: { updatedAt: new Date() } })
  if (!r.count) throw new DiscountError('Solo se aplican descuentos a cotizaciones abiertas.')
  return tx.quotation.findUniqueOrThrow({
    where: { id },
    select: {
      number: true, status: true, total: true,
      items: { select: { id: true, quantity: true, unitPrice: true, discountPct: true, product: { select: { sku: true, cost: true, taxRate: true } } } },
    },
  })
}

/** Aplica el mismo descuento a todas las líneas, sobre el precio ya cotizado y sin romper el margen mínimo. */
async function applyDiscount(tx: Prisma.TransactionClient, id: string, discount: number, min: number, user: CurrentUser, note: string) {
  const q = await lockOpen(tx, id)
  if (!q.items.length) throw new DiscountError('La cotización no tiene productos.')
  const current = Math.max(...q.items.map((i) => Number(i.discountPct)))
  if (discount <= current) throw new DiscountError(`La cotización ya tiene un descuento de ${current} %. Indique uno mayor.`)
  let subtotal = 0, off = 0, tax = 0
  for (const i of q.items) {
    const r = priceLine({ listPrice: Number(i.unitPrice), cost: i.product.cost === null ? null : Number(i.product.cost), quantity: i.quantity, discountPct: discount, minMarginPct: min })
    if (!r.ok) throw new DiscountError(`${i.product.sku}: ${r.error}`)
    const gross = i.quantity * Number(i.unitPrice)
    const lineOff = gross * (discount / 100)
    subtotal += gross
    off += lineOff
    tax += (gross - lineOff) * (Number(i.product.taxRate) / 100)
    await tx.quotationItem.update({ where: { id: i.id }, data: { discountPct: discount, lineTotal: round2(gross - lineOff) } })
  }
  const total = round2(subtotal - off + tax)
  await tx.quotation.update({ where: { id }, data: { subtotal: round2(subtotal), discount: round2(off), tax: round2(tax), total } })
  await tx.quotationStatusHistory.create({ data: { quotationId: id, fromStatus: q.status, toStatus: q.status, note, userId: user.id, userName: user.name } })
  return { number: q.number, before: Number(q.total), total }
}

/** Pide un descuento (quotes.edit, sobre las propias). Quien puede aprobar descuentos lo aplica de una vez. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('quotes.edit')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, requestSchema)
  if (!body.ok) return body.response
  const { descuento, motivo } = body.data

  try {
    const q = await prisma.quotation.findFirst({ where: openWhere(id), select: { number: true, advisorCode: true, total: true, customerId: true, customer: { select: { name: true } } } })
    if (!q) return badRequest('La cotización no existe o ya está cerrada.', 404)
    if (g.user.role === 'ASESOR' && (!q.advisorCode || q.advisorCode !== (await ownEmployeeCode(g.user)))) return badRequest('Solo puede pedir descuentos para sus propias cotizaciones.', 403)

    if (can(g.user, 'quotes.approve_discount')) {
      const min = await minMarginPct()
      const r = await prisma.$transaction(async (tx) => {
        const applied = await applyDiscount(tx, id, descuento, min, g.user, `Descuento de ${descuento} % aplicado: ${motivo}`)
        // Si había una solicitud, queda atendida con este descuento.
        await tx.followUpTask.updateMany({ where: pendingWhere(id), data: { status: 'COMPLETADA', completedAt: new Date() } })
        return applied
      })
      await audit(g.user, 'APLICAR_DESCUENTO', 'Quotation', id, { numero: q.number, descuento, totalAntes: r.before, total: r.total })
      return NextResponse.json({ message: `Descuento de ${descuento} % aplicado a ${q.number}. Nuevo total: ${formatCOP(r.total)}.` })
    }

    await prisma.$transaction(async (tx) => {
      const locked = await lockOpen(tx, id)
      const current = Math.max(0, ...locked.items.map((i) => Number(i.discountPct)))
      if (descuento <= current) throw new DiscountError(`La cotización ya tiene un descuento de ${current} %. Pida uno mayor.`)
      if (await tx.followUpTask.count({ where: pendingWhere(id) })) throw new DiscountError('La cotización ya tiene una solicitud de descuento por resolver.')
      await tx.followUpTask.create({ data: { title: discountTitle(descuento, q.number), description: motivo, dueDate: new Date(), priority: 'ALTA', customerId: q.customerId, quotationId: id, createdById: g.user.id } })
    })
    await audit(g.user, 'SOLICITAR_DESCUENTO', 'Quotation', id, { numero: q.number, descuento, motivo })
    await notifyPermission('quotes.approve_discount', {
      type: 'DESCUENTO_SOLICITADO', title: `${g.user.name} pide ${descuento} % en ${q.number}`,
      message: `${q.customer?.name ?? 'Mostrador'} · ${formatCOP(Number(q.total))} · ${motivo}`, link: '/admin/cotizaciones?filtro=descuentos',
    }, g.user.id)
    return NextResponse.json({ message: `Solicitud de ${descuento} % enviada a Coordinación y Gerencia.` }, { status: 201 })
  } catch (e) {
    if (e instanceof DiscountError) return badRequest(e.message, 409)
    return serverError('Error solicitando descuento', e)
  }
}

/** Aprueba (con el mismo porcentaje u otro) o rechaza la solicitud de descuento pendiente (quotes.approve_discount). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('quotes.approve_discount')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, resolveSchema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const min = await minMarginPct()
    const r = await prisma.$transaction(async (tx) => {
      const q = await lockOpen(tx, id)
      const task = await tx.followUpTask.findFirst({ where: pendingWhere(id), select: { id: true, title: true, description: true, createdById: true } })
      if (!task) throw new DiscountError('La solicitud ya fue resuelta por otra persona.')
      const requested = discountFromTitle(task.title)
      const granted = d.decision === 'APROBAR' ? (d.descuento ?? requested) : null
      if (d.decision === 'APROBAR' && !granted) throw new DiscountError('Indique el porcentaje que aprueba.')
      const result = `${granted ? `Aprobado ${granted} %` : 'Rechazado'} por ${g.user.name}${d.nota ? `: ${d.nota}` : ''}`
      const applied = granted ? await applyDiscount(tx, id, granted, min, g.user, `Descuento de ${granted} % aprobado${d.nota ? `: ${d.nota}` : ''}`) : null
      if (!granted) await tx.quotationStatusHistory.create({ data: { quotationId: id, fromStatus: q.status, toStatus: q.status, note: `Descuento de ${requested} % rechazado: ${d.nota}`, userId: g.user.id, userName: g.user.name } })
      await tx.followUpTask.update({ where: { id: task.id }, data: { status: granted ? 'COMPLETADA' : 'CANCELADA', completedAt: new Date(), description: [task.description, result].filter(Boolean).join('\n') } })
      return { number: q.number, requested, granted, total: applied?.total ?? null, requester: task.createdById }
    })
    await audit(g.user, r.granted ? 'APROBAR_DESCUENTO' : 'RECHAZAR_DESCUENTO', 'Quotation', id, { numero: r.number, pedido: r.requested, aprobado: r.granted, total: r.total })
    if (r.requester && r.requester !== g.user.id) {
      await notifyUsers([r.requester], {
        type: 'DESCUENTO_RESUELTO', title: r.granted ? `Descuento de ${r.granted} % aprobado en ${r.number}` : `Descuento rechazado en ${r.number}`,
        message: [r.total === null ? null : `Nuevo total: ${formatCOP(r.total)}.`, d.nota].filter(Boolean).join(' ') || 'Revise el detalle de la cotización.', link: '/admin/cotizaciones',
      })
    }
    return NextResponse.json({ message: r.granted ? `Descuento de ${r.granted} % aprobado en ${r.number}. Nuevo total: ${formatCOP(r.total)}.` : `Descuento rechazado en ${r.number}.` })
  } catch (e) {
    if (e instanceof DiscountError) return badRequest(e.message, 409)
    return serverError('Error resolviendo descuento', e)
  }
}
