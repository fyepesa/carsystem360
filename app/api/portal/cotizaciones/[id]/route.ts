import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, serverError } from '@/lib/api'
import { notifyQuoteOwner } from '@/lib/avisos-internos'
import { DISCOUNT_PREFIX } from '@/lib/filtros'
import { formatCOP, formatDate } from '@/lib/format'
import { QUOTE_LABEL, REJECT_REASONS, answerableWhere, quoteState } from '@/lib/portal'
import type { DetailPayload } from '@/components/admin/detail-dialog'

export const dynamic = 'force-dynamic'

/** Detalle de una cotización propia (portal.own), sin notas internas ni existencias. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('portal.own')
  if (!g.ok) return g.response
  if (!g.user.customerId) return badRequest('Su cuenta no está vinculada a una ficha de cliente.', 403)
  const { id } = await params
  try {
    const q = await prisma.quotation.findFirst({
      where: { id, customerId: g.user.customerId, deletedAt: null },
      select: {
        date: true, validUntil: true, status: true, isHistorical: true, vehicleText: true, requestText: true, subtotal: true, discount: true, tax: true, total: true,
        order: { select: { number: true } },
        items: { orderBy: { createdAt: 'asc' }, select: { id: true, description: true, quantity: true, unitPrice: true, discountPct: true, lineTotal: true, product: { select: { sku: true } } } },
      },
    })
    if (!q) return badRequest('La cotización no existe.', 404)
    const payload: DetailPayload = {
      facts: [
        { label: 'Estado', value: quoteState(q) === 'VENCIDA' ? 'Vencida' : (QUOTE_LABEL[q.status] ?? q.status) }, { label: 'Fecha', value: formatDate(q.date) },
        ...(q.validUntil ? [{ label: 'Válida hasta', value: formatDate(q.validUntil) }] : []),
        ...(q.order ? [{ label: 'Pedido', value: q.order.number }] : []), ...(q.vehicleText ? [{ label: 'Vehículo', value: q.vehicleText }] : []),
        { label: 'Subtotal', value: formatCOP(Number(q.subtotal)) },
        ...(Number(q.discount) > 0 ? [{ label: 'Descuento', value: formatCOP(Number(q.discount)) }] : []),
        { label: 'IVA', value: formatCOP(Number(q.tax)) }, { label: 'Total', value: formatCOP(Number(q.total)) },
        ...(q.requestText ? [{ label: 'Su solicitud', value: q.requestText }] : []),
      ],
      columns: ['Referencia', 'Producto', 'Cantidad', 'Precio', 'Desc.', 'Total'],
      lines: q.items.map((i) => ({ id: i.id, cells: [i.product.sku, i.description, String(i.quantity), formatCOP(Number(i.unitPrice)), `${Number(i.discountPct).toLocaleString('es-CO')} %`, formatCOP(Number(i.lineTotal))] })),
      sections: [],
    }
    return NextResponse.json(payload)
  } catch (e) {
    return serverError('Error consultando cotización del portal', e)
  }
}

const schema = z.discriminatedUnion('respuesta', [
  // El total que el cliente vio: si la cotización cambió después de abrir la página, debe revisarla de nuevo.
  z.object({ respuesta: z.literal('ACEPTAR'), total: z.coerce.number({ error: 'Actualice la página e intente de nuevo.' }), nota: optText(300) }),
  z.object({ respuesta: z.literal('RECHAZAR'), motivo: z.enum(REJECT_REASONS.map((r) => r.value) as [string, ...string[]], { error: 'Seleccione el motivo.' }), nota: optText(300) }),
], { error: 'Respuesta no válida.' })

/**
 * El cliente acepta o rechaza su cotización vigente (portal.own).
 * Aceptar no crea el pedido: el asesor lo genera, porque ahí se verifican el stock y el crédito.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('portal.own')
  if (!g.ok) return g.response
  if (!g.user.customerId) return badRequest('Su cuenta no está vinculada a una ficha de cliente.', 403)
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const q = await prisma.quotation.findFirst({
      where: { id, customerId: g.user.customerId, deletedAt: null },
      select: { number: true, status: true, validUntil: true, isHistorical: true, total: true, advisorCode: true, customer: { select: { code: true, name: true } }, _count: { select: { items: true } } },
    })
    if (!q) return badRequest('La cotización no existe.', 404)
    const state = quoteState(q)
    if (state === 'VENCIDA') return badRequest('La cotización ya venció. Pida que se la actualicen.', 409)
    if (state !== 'RESPONDER' || q._count.items === 0) return badRequest('Esta cotización no está disponible para responder.', 409)
    const accept = d.respuesta === 'ACEPTAR'
    if (accept && d.total !== Number(q.total)) return badRequest('El valor de la cotización cambió. Actualice la página y revísela de nuevo.', 409)

    const to = accept ? 'ACEPTADA' : 'RECHAZADA'
    const ok = await prisma.$transaction(async (tx) => {
      const r = await tx.quotation.updateMany({
        where: { ...answerableWhere(id, g.user.customerId!), total: q.total },
        data: accept ? { status: to } : { status: to, lossReason: d.motivo, lossNotes: d.nota ?? null },
      })
      if (!r.count) return false
      const note = [accept ? 'Aceptada por el cliente en el portal' : `Rechazada por el cliente en el portal: ${d.motivo}`, d.nota].filter(Boolean).join(' · ')
      await tx.quotationStatusHistory.create({ data: { quotationId: id, fromStatus: q.status, toStatus: to, note, userId: g.user.id, userName: g.user.name } })
      // Un descuento sin resolver ya no aplica: el cliente respondió sobre el precio que vio.
      await tx.followUpTask.updateMany({ where: { quotationId: id, status: 'PENDIENTE', title: { startsWith: DISCOUNT_PREFIX } }, data: { status: 'CANCELADA' } })
      return true
    })
    if (!ok) return badRequest('La cotización cambió. Actualice la página y revísela de nuevo.', 409)

    await audit(g.user, accept ? 'PORTAL_ACEPTAR_COTIZACION' : 'PORTAL_RECHAZAR_COTIZACION', 'Quotation', id, { numero: q.number, cliente: q.customer?.code, ...(accept ? { total: Number(q.total) } : { motivo: d.motivo }) })
    await notifyQuoteOwner(q.advisorCode, {
      type: accept ? 'COTIZACION_ACEPTADA' : 'COTIZACION_RECHAZADA', title: `${q.customer?.name ?? 'El cliente'} ${accept ? 'aceptó' : 'rechazó'} ${q.number}`,
      message: accept ? `${formatCOP(Number(q.total))}. Conviértala en pedido para reservar el stock.${d.nota ? ` Nota: ${d.nota}` : ''}` : `Motivo: ${d.motivo}.${d.nota ? ` ${d.nota}` : ''}`,
      link: accept ? '/admin/cotizaciones?filtro=aceptadas' : '/admin/cotizaciones',
    })
    return NextResponse.json({ message: accept ? `Cotización ${q.number} aceptada. Un asesor confirmará su pedido.` : `Cotización ${q.number} rechazada. Gracias por contarnos el motivo.` })
  } catch (e) {
    return serverError('Error respondiendo cotización del portal', e)
  }
}
