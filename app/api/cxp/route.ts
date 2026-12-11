import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, isUniqueViolation, optDate, parseBody, reqText } from '@/lib/api'
import { createPurchaseInvoice } from '@/lib/contabilidad/cxp'
import { CONCEPTOS_COMPRA } from '@/lib/contabilidad/impuestos'
import { handleAccountingError, thirdPartyFields } from '@/lib/contabilidad/http'
import { thirdPartyFromForm } from '@/lib/contabilidad/tercero-form'
import { formatCOP } from '@/lib/format'

export const dynamic = 'force-dynamic'

const schema = z.object({
  supplierId: z.string().min(5, 'Seleccione el proveedor.'),
  purchaseOrderId: z.string().optional().transform((v) => v || undefined),
  supplierNumber: reqText('El número de la factura del proveedor', 40, 1),
  issueDate: optDate('Fecha de la factura'),
  dueDate: optDate('Vencimiento'),
  concept: z.enum(CONCEPTOS_COMPRA).default('INVENTARIO'),
  subtotal: z.coerce.number().positive().max(100_000_000_000).optional(),
  vatRate: z.coerce.number().min(0).max(100).default(19),
  expenseAccount: z.string().trim().regex(/^(\d{4,10})?$/, 'Cuenta inválida.').optional().transform((v) => v || undefined),
  notes: z.string().trim().max(400).optional(),
  ...thirdPartyFields,
})

/** Registra la factura de un proveedor como cuenta por pagar, con IVA descontable y retenciones (payables.manage). */
export async function POST(req: Request) {
  const g = await apiGuard('payables.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  try {
    const s = await prisma.supplier.findUnique({ where: { id: d.supplierId }, select: { name: true } })
    if (!s) return badRequest('El proveedor no existe.', 404)
    const tp = thirdPartyFromForm(d, s.name)
    if (!tp.ok) return badRequest(tp.error)
    const r = await createPurchaseInvoice({ ...d, issueDate: d.issueDate ?? new Date(), thirdParty: tp.data }, g.user)
    await audit(g.user, 'REGISTRAR_CXP', 'PurchaseInvoice', r.id, { factura: r.supplierNumber, total: r.total, retenciones: r.liquidation.withholdings.map((w) => `${w.code} ${w.amount}`) })
    const ret = r.liquidation.withholdings.length ? ` Retenciones: ${r.liquidation.withholdings.map((w) => `${w.name} ${formatCOP(w.amount)}`).join(', ')}.` : ''
    return NextResponse.json({ message: `Factura ${r.supplierNumber} registrada: por pagar ${formatCOP(r.total)} (FC-${r.entry.number}).${ret}` }, { status: 201 })
  } catch (e) {
    if (isUniqueViolation(e)) return badRequest('Ese número de factura ya está registrado para el proveedor.', 409)
    return handleAccountingError('Error registrando cuenta por pagar', e)
  }
}
