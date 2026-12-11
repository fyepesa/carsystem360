// Contabiliza lo pendiente: pagos recibidos y documentos aceptados que aún no tienen comprobante.
// Es idempotente (cada documento tiene su sourceKey) y se ejecuta al abrir Contabilidad y antes de cerrar un periodo.
import { prisma } from '@/lib/db'
import { getConfig } from '@/lib/contabilidad/config'
import { AccountingError, ensureSetup } from '@/lib/contabilidad/asientos'
import { NON_CASH_METHODS, postPayment, postSalesDocument } from '@/lib/contabilidad/ventas'

type Actor = { id?: string | null; name: string }

export async function syncPending(actor: Actor = { name: 'Sistema' }) {
  await ensureSetup(prisma)
  const cfg = await getConfig()
  const start = new Date(`${cfg.fechaInicio}T00:00:00-05:00`)
  const result = { documentos: 0, pagos: 0, errores: [] as string[] }

  const docs = await prisma.salesInvoice.findMany({ where: { status: { in: ['ACEPTADA', 'ANULADA'] }, journalEntryId: null }, select: { id: true, fullNumber: true }, orderBy: { issueDate: 'asc' }, take: 200 })
  for (const d of docs) {
    try {
      await prisma.$transaction((tx) => postSalesDocument(tx, d.id, cfg, { id: actor.id ?? '', name: actor.name }))
      result.documentos++
    } catch (e) {
      result.errores.push(`${d.fullNumber}: ${e instanceof AccountingError ? e.message : 'error inesperado'}`)
      if (!(e instanceof AccountingError)) console.error('Contabilizando', d.fullNumber, e)
    }
  }

  const posted = await prisma.journalEntry.findMany({ where: { sourceType: 'PAGO', date: { gte: start } }, select: { sourceId: true } })
  const done = new Set(posted.map((p) => p.sourceId))
  const pays = await prisma.payment.findMany({
    where: { paidAt: { gte: start }, method: { notIn: NON_CASH_METHODS }, order: { isHistorical: false } },
    select: { id: true, order: { select: { number: true } } },
    orderBy: { paidAt: 'asc' },
    take: 1000,
  })
  for (const p of pays) {
    if (done.has(p.id)) continue
    try {
      const r = await prisma.$transaction((tx) => postPayment(tx, p.id, cfg))
      if (r?.created) result.pagos++
    } catch (e) {
      result.errores.push(`Pago del pedido ${p.order.number}: ${e instanceof AccountingError ? e.message : 'error inesperado'}`)
      if (!(e instanceof AccountingError)) console.error('Contabilizando pago', p.id, e)
    }
  }
  return result
}
