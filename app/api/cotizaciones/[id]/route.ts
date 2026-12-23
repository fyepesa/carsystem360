import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, serverError } from '@/lib/api'
import { QUOTATION_SETTABLE } from '@/lib/catalogs'
import { ownEmployeeCode, quoteScope } from '@/lib/scope'
import { formatCOP, formatDate, formatDateTime } from '@/lib/format'
import type { DetailPayload } from '@/components/admin/detail-dialog'

export const dynamic = 'force-dynamic'

const schema = z.object({
  status: z.enum(QUOTATION_SETTABLE, { error: 'Seleccione un estado válido.' }),
  note: optText(300),
})

const QUOTE_LABEL: Record<string, string> = {
  NUEVA: 'Nueva', EN_REVISION: 'En revisión', PENDIENTE_INFO: 'Pendiente de información', COTIZADA: 'Cotizada', ENVIADA: 'Enviada',
  EN_SEGUIMIENTO: 'En seguimiento', ACEPTADA: 'Aceptada', RECHAZADA: 'Rechazada', VENCIDA: 'Vencida', CONVERTIDA: 'Convertida en pedido',
}

/** Detalle de una cotización: líneas con lo disponible hoy, vigencia e historial (quotes.view, dentro del alcance). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('quotes.view')
  if (!g.ok) return g.response
  const { id } = await params
  try {
    const q = await prisma.quotation.findFirst({
      where: { AND: [{ id }, quoteScope(g.user)] },
      select: {
        date: true, validUntil: true, channel: true, vehicleText: true, requestText: true, notes: true, subtotal: true, discount: true, tax: true, total: true, lossReason: true, lossNotes: true,
        customer: { select: { code: true, name: true, phone: true, email: true } }, advisor: { select: { label: true } }, order: { select: { number: true } },
        items: { orderBy: { createdAt: 'asc' }, select: { id: true, description: true, quantity: true, unitPrice: true, discountPct: true, lineTotal: true, product: { select: { sku: true, stockOnHand: true, stockReserved: true } } } },
        history: { orderBy: { createdAt: 'asc' }, select: { toStatus: true, note: true, userName: true, createdAt: true } },
      },
    })
    if (!q) return badRequest('La cotización no existe o no está a su cargo.', 404)
    const fact = (label: string, value?: string | null) => (value ? [{ label, value }] : [])
    const payload: DetailPayload = {
      facts: [
        { label: 'Cliente', value: q.customer ? `${q.customer.code} · ${q.customer.name}` : 'Mostrador' },
        ...fact('Teléfono', q.customer?.phone), ...fact('Correo', q.customer?.email),
        { label: 'Fecha', value: formatDate(q.date) },
        ...(q.validUntil ? [{ label: 'Válida hasta', value: formatDate(q.validUntil) }] : []),
        ...fact('Asesor', q.advisor?.label ?? 'Sin asignar'), ...fact('Canal', q.channel), ...fact('Vehículo', q.vehicleText), ...fact('Pedido', q.order?.number),
        { label: 'Subtotal', value: formatCOP(Number(q.subtotal)) },
        ...(Number(q.discount) > 0 ? [{ label: 'Descuento', value: formatCOP(Number(q.discount)) }] : []),
        { label: 'IVA', value: formatCOP(Number(q.tax)) }, { label: 'Total', value: formatCOP(Number(q.total)) },
        ...fact('Solicitud del cliente', q.requestText), ...fact('Notas', q.notes), ...fact('Motivo de pérdida', [q.lossReason, q.lossNotes].filter(Boolean).join(' · ')),
      ],
      columns: ['SKU', 'Producto', 'Cantidad', 'Disponible hoy', 'Precio', 'Desc.', 'Total línea'],
      lines: q.items.map((i) => ({
        id: i.id,
        cells: [i.product.sku, i.description, String(i.quantity), String(i.product.stockOnHand - i.product.stockReserved), formatCOP(Number(i.unitPrice)), `${Number(i.discountPct).toLocaleString('es-CO')} %`, formatCOP(Number(i.lineTotal))],
      })),
      sections: [{ title: 'Historial', items: q.history.map((h) => ({ title: `${QUOTE_LABEL[h.toStatus] ?? h.toStatus} · ${formatDateTime(h.createdAt)}`, detail: [h.note, h.userName].filter(Boolean).join(' · ') })) }].filter((s) => s.items.length),
    }
    return NextResponse.json(payload)
  } catch (e) {
    return serverError('Error consultando cotización', e)
  }
}

/** Cambia el estado de una cotización (quotes.edit). El asesor solo sobre las suyas. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('quotes.edit')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const q = await prisma.quotation.findFirst({ where: { id, deletedAt: null }, select: { id: true, number: true, status: true, advisorCode: true } })
    if (!q) return badRequest('La cotización no existe.', 404)
    if (q.status === 'CONVERTIDA') return badRequest('La cotización ya fue convertida en pedido; no se puede cambiar su estado.', 409)
    if (g.user.role === 'ASESOR') {
      const code = await ownEmployeeCode(g.user)
      if (!q.advisorCode || q.advisorCode !== code) return badRequest('Solo puede modificar sus propias cotizaciones.', 403)
    }
    if (q.status === d.status) return badRequest('La cotización ya está en ese estado.')

    await prisma.$transaction([
      prisma.quotation.update({ where: { id }, data: { status: d.status as never } }),
      prisma.quotationStatusHistory.create({ data: { quotationId: id, fromStatus: q.status as never, toStatus: d.status as never, note: d.note ?? null, userId: g.user.id, userName: g.user.name } }),
    ])
    await audit(g.user, 'CAMBIAR_ESTADO_COTIZACION', 'Quotation', id, { numero: q.number, de: q.status, a: d.status })
    return NextResponse.json({ message: `Cotización ${q.number} ahora está ${d.status}.` })
  } catch (e) {
    return serverError('Error cambiando estado de cotización', e)
  }
}
