// Cuentas por pagar: factura del proveedor con IVA descontable y retenciones, pagos (egresos) y anulación.
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { getConfig, getEmpresa, type ConfigContable } from '@/lib/contabilidad/config'
import { AccountingError, postEntry, toNumber } from '@/lib/contabilidad/asientos'
import { thirdPartyForSupplier, type ThirdPartyInput } from '@/lib/contabilidad/terceros'
import { withholdingConcept, type ConceptoCompra } from '@/lib/contabilidad/impuestos'
import { computeWithholdings, round2, type EntryLineInput, type WithholdingResult } from '@/lib/contabilidad/reglas'

type Tx = Prisma.TransactionClient
type Actor = { id: string; name: string }

export interface PurchaseInvoiceInput {
  supplierId: string
  purchaseOrderId?: string
  supplierNumber: string
  issueDate: Date
  dueDate?: Date
  concept: ConceptoCompra
  /** Si no se indica y hay orden de compra, se toma lo recibido × costo unitario */
  subtotal?: number
  vatRate: number
  expenseAccount?: string
  notes?: string
  thirdParty?: ThirdPartyInput
}

/** Calcula la liquidación sin guardar (para previsualizar en pantalla y para guardar). */
export async function liquidate(tx: Tx, input: { thirdPartyId: string; concept: ConceptoCompra; subtotal: number; vatRate: number }, cfg: ConfigContable) {
  const [{ data: empresa }, payee, rules] = await Promise.all([
    getEmpresa(),
    tx.thirdParty.findUniqueOrThrow({ where: { id: input.thirdPartyId } }),
    tx.taxRule.findMany({ where: { active: true } }),
  ])
  const vat = payee.vatRegime === 'RESPONSABLE_IVA' ? round2((input.subtotal * input.vatRate) / 100) : 0
  const withholdings: WithholdingResult[] = computeWithholdings({
    concept: withholdingConcept(input.concept), base: input.subtotal, vat, uvt: cfg.uvt,
    payer: { isWithholdingAgent: empresa.esAgenteRetencion, isLargeTaxpayer: empresa.esGranContribuyente },
    payee: { isDeclarant: payee.isDeclarant, isSelfWithholder: payee.isSelfWithholder, isSimpleRegime: payee.isSimpleRegime, vatRegime: payee.vatRegime, personType: payee.personType },
    rules: rules.map((r) => ({ code: r.code, kind: r.kind, name: r.name, rate: toNumber(r.rate), rateNonDeclarant: r.rateNonDeclarant == null ? null : toNumber(r.rateNonDeclarant), baseUvt: toNumber(r.baseUvt), concept: r.concept, accountCode: r.accountCode, active: r.active })),
    icaAgent: empresa.esAgenteReteIca,
  })
  const sum = (k: string) => round2(withholdings.filter((w) => w.kind === k).reduce((s, w) => s + w.amount, 0))
  const retefuente = sum('RETEFUENTE'), reteiva = sum('RETEIVA'), reteica = sum('RETEICA')
  return { vat, withholdings, retefuente, reteiva, reteica, total: round2(input.subtotal + vat - retefuente - reteiva - reteica) }
}

function debitAccount(concept: ConceptoCompra, cfg: ConfigContable, explicit?: string) {
  if (explicit) return explicit
  const c = cfg.cuentas
  return concept === 'INVENTARIO' ? c.inventario : concept === 'SERVICIOS' ? c.gastoServicios : concept === 'HONORARIOS' ? c.gastoHonorarios : concept === 'ARRENDAMIENTOS' ? c.gastoArrendamientos : c.gastoDiversos
}

export async function createPurchaseInvoice(input: PurchaseInvoiceInput, actor: Actor) {
  const cfg = await getConfig()
  return prisma.$transaction(async (tx) => {
    let subtotal = input.subtotal
    if (input.purchaseOrderId) {
      const po = await tx.purchaseOrder.findUnique({ where: { id: input.purchaseOrderId }, select: { id: true, number: true, status: true, supplierId: true, items: { select: { quantityReceived: true, unitCost: true } } } })
      if (!po) throw new AccountingError('La orden de compra no existe.', 404)
      if (po.supplierId !== input.supplierId) throw new AccountingError('La orden de compra es de otro proveedor.')
      if (po.status !== 'RECIBIDA') throw new AccountingError(`La orden ${po.number} aún no se ha recibido.`)
      await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${po.id} FOR UPDATE`
      const dup = await tx.purchaseInvoice.findFirst({ where: { purchaseOrderId: po.id, status: { not: 'ANULADA' } }, select: { supplierNumber: true } })
      if (dup) throw new AccountingError(`La orden ${po.number} ya tiene registrada la factura ${dup.supplierNumber}.`, 409)
      subtotal ??= round2(po.items.reduce((s, i) => s + i.quantityReceived * toNumber(i.unitCost), 0))
    }
    if (!subtotal || subtotal <= 0) throw new AccountingError('Indique el subtotal (antes de IVA) de la factura.')
    const thirdPartyId = await thirdPartyForSupplier(tx, input.supplierId, input.thirdParty)
    const liq = await liquidate(tx, { thirdPartyId, concept: input.concept, subtotal, vatRate: input.vatRate }, cfg)
    const due = input.dueDate ?? new Date(input.issueDate.getTime() + cfg.diasCreditoProveedor * 86_400_000)
    const pi = await tx.purchaseInvoice.create({
      data: {
        supplierId: input.supplierId, thirdPartyId, purchaseOrderId: input.purchaseOrderId ?? null, supplierNumber: input.supplierNumber, concept: input.concept,
        expenseAccount: input.expenseAccount ?? null, issueDate: input.issueDate, dueDate: due, subtotal, vat: liq.vat, retefuente: liq.retefuente, reteiva: liq.reteiva,
        reteica: liq.reteica, total: liq.total, notes: input.notes ?? null, createdById: actor.id, userName: actor.name,
      },
      select: { id: true, supplierNumber: true, total: true },
    })
    const c = cfg.cuentas
    const lines: EntryLineInput[] = [
      { accountCode: debitAccount(input.concept, cfg, input.expenseAccount), debit: subtotal, thirdPartyId, description: `Factura ${input.supplierNumber}` },
      ...(liq.vat > 0 ? [{ accountCode: c.ivaDescontable, debit: liq.vat, thirdPartyId, taxBase: subtotal, description: 'IVA descontable' }] : []),
      ...liq.withholdings.map((w) => ({ accountCode: w.accountCode, credit: w.amount, thirdPartyId, taxBase: w.base, description: `${w.name} ${w.rate} %` })),
      { accountCode: input.concept === 'INVENTARIO' ? c.proveedores : c.costosGastosPorPagar, credit: liq.total, thirdPartyId },
    ]
    const e = await postEntry(tx, { type: 'FC', date: input.issueDate, description: `Factura de compra ${input.supplierNumber}`, lines, sourceType: 'COMPRA', sourceId: pi.id, sourceKey: `compra:${pi.id}`, documentRef: input.supplierNumber, actor })
    await tx.purchaseInvoice.update({ where: { id: pi.id }, data: { journalEntryId: e.id } })
    return { ...pi, total: liq.total, liquidation: liq, entry: e }
  })
}

export async function paySupplier(purchaseInvoiceId: string, p: { amount: number; method: string; reference?: string; date?: Date }, actor: Actor) {
  const cfg = await getConfig()
  const amount = round2(p.amount)
  if (amount <= 0) throw new AccountingError('El valor debe ser mayor que cero.')
  return prisma.$transaction(async (tx) => {
    // Incremento atómico: dos pagos simultáneos no pueden superar el total.
    const updated = await tx.purchaseInvoice.update({ where: { id: purchaseInvoiceId }, data: { paidAmount: { increment: amount } }, select: { id: true, total: true, paidAmount: true, status: true, supplierNumber: true, thirdPartyId: true, concept: true } })
      .catch((e: unknown) => {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2025') throw new AccountingError('La cuenta por pagar no existe.', 404)
        throw e
      })
    if (updated.status === 'ANULADA') throw new AccountingError('La cuenta por pagar está anulada.')
    const total = toNumber(updated.total)
    const paid = toNumber(updated.paidAmount)
    if (paid > total + 0.5) throw new AccountingError(`El pago excede el saldo (${round2(total - paid + amount)}).`)
    const status = paid >= total - 0.5 ? 'PAGADA' : 'PARCIAL'
    const date = p.date ?? new Date()
    const sp = await tx.supplierPayment.create({ data: { purchaseInvoiceId, amount, method: p.method, reference: p.reference ?? null, paidAt: date, userName: actor.name }, select: { id: true } })
    const c = cfg.cuentas
    const e = await postEntry(tx, {
      type: 'CE', date, description: `Pago a proveedor · factura ${updated.supplierNumber}`,
      lines: [
        { accountCode: updated.concept === 'INVENTARIO' ? c.proveedores : c.costosGastosPorPagar, debit: amount, thirdPartyId: updated.thirdPartyId },
        { accountCode: p.method === 'Efectivo' ? c.caja : c.bancos, credit: amount, description: p.reference ?? p.method },
      ],
      sourceType: 'PAGO_PROVEEDOR', sourceId: sp.id, sourceKey: `egreso:${sp.id}`, documentRef: updated.supplierNumber, actor,
    })
    await tx.supplierPayment.update({ where: { id: sp.id }, data: { journalEntryId: e.id } })
    await tx.purchaseInvoice.update({ where: { id: purchaseInvoiceId }, data: { status } })
    return { status, entry: e, balance: round2(total - paid) }
  })
}

/** Anula una cuenta por pagar sin pagos: registra el comprobante contrario. */
export async function voidPurchaseInvoice(id: string, reason: string, actor: Actor) {
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.purchaseInvoice.updateMany({ where: { id, status: 'PENDIENTE', paidAmount: 0 }, data: { status: 'ANULADA', notes: `Anulada: ${reason}`.slice(0, 400) } })
    if (claimed.count === 0) throw new AccountingError('Solo se anulan cuentas por pagar pendientes y sin pagos.', 409)
    const pi = await tx.purchaseInvoice.findUniqueOrThrow({ where: { id }, select: { journalEntryId: true, supplierNumber: true } })
    if (!pi.journalEntryId) return { reversed: false }
    const orig = await tx.journalEntry.findUniqueOrThrow({ where: { id: pi.journalEntryId }, include: { lines: { include: { account: { select: { code: true } } } } } })
    const e = await postEntry(tx, {
      type: 'FC', date: new Date(), description: `Anulación de la factura de compra ${pi.supplierNumber}: ${reason}`.slice(0, 300),
      lines: orig.lines.map((l) => ({ accountCode: l.account.code, debit: toNumber(l.credit), credit: toNumber(l.debit), thirdPartyId: l.thirdPartyId, description: 'Anulación', taxBase: l.taxBase == null ? null : -toNumber(l.taxBase) })),
      sourceType: 'COMPRA', sourceId: id, sourceKey: `compra-anulada:${id}`, documentRef: pi.supplierNumber, actor,
    })
    return { reversed: true, entry: e }
  })
}
