// Ventas: factura electrónica desde el pedido, notas crédito, retenciones que nos practican y recibos de caja.
// Cada documento genera su comprobante contable automáticamente (idempotente por sourceKey).
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { getConfig, getEmpresa, type ConfigContable } from '@/lib/contabilidad/config'
import { AccountingError, postEntry, toNumber } from '@/lib/contabilidad/asientos'
import { DIAN_DOC_CODE, thirdPartyForCustomer, type ThirdPartyInput } from '@/lib/contabilidad/terceros'
import { periodOf, resolutionStatus, round2, type EntryLineInput } from '@/lib/contabilidad/reglas'
import { currentProvider, type EInvoiceDocument, type EInvoiceParty } from '@/lib/integraciones/factura-electronica'
import { integrationEnv } from '@/lib/plataforma/tenancy'
import { adjustStock, registerPayment, toMoney } from '@/lib/stock'

type Tx = Prisma.TransactionClient
type Actor = { id: string; name: string }

/** Medios de pago que no son dinero: tienen su propio comprobante. */
export const NON_CASH_METHODS = ['Retención', 'Nota crédito']

export const NOTE_CONCEPTS: Record<string, string> = {
  '1': 'Devolución parcial de los bienes',
  '2': 'Anulación de la factura electrónica',
  '3': 'Rebaja o descuento parcial o total',
  '4': 'Ajuste de precio',
  '5': 'Otros',
}

const startOfDayBogota = (ymd: string) => new Date(`${ymd}T00:00:00-05:00`)

// ───────────── Factura de venta ─────────────

export interface InvoiceOptions {
  paymentForm: 'CONTADO' | 'CREDITO'
  dueDays?: number
  paymentMeans?: string
  thirdParty?: ThirdPartyInput
}

async function partyOf(tx: Tx, thirdPartyId: string): Promise<EInvoiceParty> {
  const t = await tx.thirdParty.findUniqueOrThrow({ where: { id: thirdPartyId } })
  return {
    documentType: t.documentType, dianDocumentCode: DIAN_DOC_CODE[t.documentType] ?? '13', documentNumber: t.documentNumber, dv: t.dv, name: t.name,
    personType: t.personType, vatRegime: t.vatRegime, fiscalResponsibilities: t.fiscalResponsibilities, email: t.email, address: t.address, city: t.city, cityCode: t.cityCode,
  }
}

async function issuerParty(): Promise<EInvoiceParty> {
  const { data: e } = await getEmpresa()
  return {
    documentType: 'NIT', dianDocumentCode: '31', documentNumber: e.nit, dv: e.dv, name: e.razonSocial, personType: e.personType, vatRegime: e.vatRegime,
    fiscalResponsibilities: e.responsabilidades, email: e.email, address: e.direccion, city: e.municipio, cityCode: e.codigoMunicipio,
  }
}

/** Toma el siguiente número de la resolución vigente de forma atómica (dos facturas nunca comparten número). */
async function takeNumber(tx: Tx, kind: string, now: Date) {
  const list = await tx.invoiceResolution.findMany({ where: { documentKind: kind, active: true }, orderBy: { validFrom: 'asc' } })
  let lastError = 'No hay una resolución de numeración DIAN activa. Regístrela en Contabilidad › Facturación electrónica.'
  for (const r of list) {
    const st = resolutionStatus(r, now)
    if (!st.usable) {
      lastError = `Resolución ${r.resolutionNumber} (${r.prefix}): ${st.error}`
      continue
    }
    const rows = await tx.$queryRaw<{ n: number }[]>`
      UPDATE "InvoiceResolution" SET "nextNumber" = "nextNumber" + 1, "updatedAt" = now()
      WHERE "id" = ${r.id} AND "nextNumber" <= "rangeTo" AND "active" = true
      RETURNING "nextNumber" - 1 AS n`
    if (rows.length) return { resolution: r, number: Number(rows[0].n), warning: st.warning }
  }
  throw new AccountingError(lastError, 409)
}

/** Construye el documento canónico para el proveedor a partir de la factura guardada. */
export async function buildDocument(tx: Tx, invoiceId: string): Promise<EInvoiceDocument> {
  const inv = await tx.salesInvoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { lines: true, resolution: true, reference: true } })
  return {
    kind: inv.kind as EInvoiceDocument['kind'], number: inv.fullNumber, prefix: inv.prefix, consecutive: inv.number, issuedAt: inv.issueDate, dueDate: inv.dueDate,
    paymentForm: inv.paymentForm as 'CONTADO' | 'CREDITO', paymentMeans: inv.paymentMeans, currency: 'COP', environment: inv.environment as 'PRUEBAS' | 'PRODUCCION',
    resolution: inv.resolution ? { number: inv.resolution.resolutionNumber, prefix: inv.resolution.prefix, from: inv.resolution.rangeFrom, to: inv.resolution.rangeTo, validFrom: inv.resolution.validFrom, validTo: inv.resolution.validTo } : null,
    technicalKey: inv.resolution?.technicalKey ?? null,
    issuer: await issuerParty(), buyer: await partyOf(tx, inv.thirdPartyId),
    lines: inv.lines.map((l) => ({ code: l.sku, description: l.description, quantity: toNumber(l.quantity), unitPrice: toNumber(l.unitPrice), discount: round2(toNumber(l.quantity) * toNumber(l.unitPrice) - toNumber(l.base)), base: toNumber(l.base), taxRate: toNumber(l.taxRate), taxAmount: toNumber(l.taxAmount) })),
    totals: { subtotal: toNumber(inv.subtotal), discount: toNumber(inv.discount), taxBase: toNumber(inv.taxBase), vat: toNumber(inv.vat), total: toNumber(inv.total) },
    reference: inv.reference ? { number: inv.reference.fullNumber, cufe: inv.reference.cufe, issueDate: inv.reference.issueDate, concept: inv.noteConcept ?? '5', reason: inv.noteReason ?? '' } : null,
    notes: null,
  }
}

/** Factura un pedido: numera, transmite al proveedor y, si queda aceptada, contabiliza. */
export async function issueInvoiceFromOrder(orderId: string, opts: InvoiceOptions, actor: Actor) {
  const now = new Date()
  const created = await prisma.$transaction(async (tx) => {
    const o = await tx.order.findUnique({
      where: { id: orderId },
      select: { id: true, number: true, status: true, isHistorical: true, customerId: true, tax: true, items: { select: { productId: true, description: true, quantity: true, unitPrice: true, discountPct: true, lineTotal: true, unitCost: true, product: { select: { sku: true, taxRate: true, cost: true } } } } },
    })
    if (!o) throw new AccountingError('El pedido no existe.', 404)
    if (o.isHistorical) throw new AccountingError('Los pedidos históricos no se facturan desde el sistema.')
    if (['CANCELADO', 'DEVUELTO', 'PENDIENTE'].includes(o.status)) throw new AccountingError(`No se factura un pedido en estado ${o.status}.`)
    // Bloquea el pedido para que dos usuarios no lo facturen a la vez.
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${o.id} FOR UPDATE`
    const dup = await tx.salesInvoice.findFirst({ where: { orderId: o.id, kind: 'FACTURA', status: { notIn: ['ANULADA', 'RECHAZADA'] } }, select: { fullNumber: true } })
    if (dup) throw new AccountingError(`El pedido ${o.number} ya tiene la factura ${dup.fullNumber}.`, 409)
    if (o.items.length === 0) throw new AccountingError('El pedido no tiene productos.')

    const thirdPartyId = await thirdPartyForCustomer(tx, o.customerId, opts.thirdParty)
    const { resolution, number, warning } = await takeNumber(tx, 'FACTURA', now)
    let subtotal = 0, discount = 0, base = 0, vat = 0
    const lines = o.items.map((it) => {
      const qty = it.quantity
      const unit = toNumber(it.unitPrice)
      const lineBase = toNumber(it.lineTotal)
      const rate = toNumber(it.product.taxRate)
      const tax = round2((lineBase * rate) / 100)
      subtotal += qty * unit
      discount += qty * unit - lineBase
      base += lineBase
      vat += tax
      const cost = it.unitCost ?? it.product.cost
      return { productId: it.productId, sku: it.product.sku, description: it.description, quantity: qty, unitPrice: unit, discountPct: toNumber(it.discountPct), base: lineBase, taxRate: rate, taxAmount: tax, unitCost: cost }
    })
    base = round2(base)
    vat = round2(vat)
    const due = opts.paymentForm === 'CREDITO' ? new Date(now.getTime() + Math.max(1, opts.dueDays ?? 30) * 86_400_000) : null
    const inv = await tx.salesInvoice.create({
      data: {
        kind: 'FACTURA', prefix: resolution.prefix, number, fullNumber: `${resolution.prefix}${number}`, resolutionId: resolution.id, orderId: o.id, thirdPartyId,
        issueDate: now, dueDate: due, paymentForm: opts.paymentForm, paymentMeans: opts.paymentMeans ?? null,
        subtotal: round2(subtotal), discount: round2(discount), taxBase: base, vat, total: round2(base + vat), status: 'PENDIENTE', environment: resolution.environment,
        provider: currentProvider(await integrationEnv()).id, createdById: actor.id, userName: actor.name, lines: { create: lines },
      },
      select: { id: true, fullNumber: true },
    })
    const mismatch = Math.abs(vat - toNumber(o.tax)) >= 1 ? `El IVA facturado (${vat}) difiere del IVA del pedido (${toNumber(o.tax)}) porque cambió la tarifa de algún producto.` : undefined
    return { ...inv, warning: [warning, mismatch].filter(Boolean).join(' ') || undefined }
  })
  const sent = await transmit(created.id, actor)
  return { ...sent, warning: created.warning }
}

/** Envía (o reenvía) el documento al proveedor y contabiliza si queda aceptado. */
export async function transmit(invoiceId: string, actor: Actor) {
  const inv = await prisma.salesInvoice.findUnique({ where: { id: invoiceId }, select: { id: true, status: true, fullNumber: true } })
  if (!inv) throw new AccountingError('El documento no existe.', 404)
  if (['ACEPTADA', 'ANULADA'].includes(inv.status)) throw new AccountingError(`El documento ${inv.fullNumber} ya está ${inv.status.toLowerCase()}.`)
  const doc = await prisma.$transaction((tx) => buildDocument(tx, invoiceId))
  const provider = currentProvider(await integrationEnv())
  const r = await provider.emit(doc)
  await prisma.integrationEvent.create({ data: { provider: `factura-electronica:${provider.id}`, eventType: doc.kind, status: r.status, reference: doc.number, payload: { message: r.message, cufe: r.cufe ?? null } } }).catch(() => undefined)
  return prisma.$transaction(async (tx) => {
    await tx.salesInvoice.update({
      where: { id: invoiceId },
      data: { status: r.status, cufe: r.cufe ?? null, qrData: r.qr ?? null, providerRef: r.providerRef ?? null, dianStatus: r.status, dianMessage: r.message, sentAt: new Date(), provider: provider.id, payload: doc as unknown as Prisma.InputJsonValue },
    })
    let entry: { type: string; number: number } | null = null
    if (r.status === 'ACEPTADA') entry = await postSalesDocument(tx, invoiceId, await getConfig(), actor)
    return { id: invoiceId, number: doc.number, status: r.status, message: r.message, simulated: !provider.live, entry }
  })
}

/** Comprobante de una factura o nota aceptada. */
export async function postSalesDocument(tx: Tx, invoiceId: string, cfg: ConfigContable, actor?: Actor | null) {
  const inv = await tx.salesInvoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { lines: true, order: { select: { id: true, number: true } } } })
  const c = cfg.cuentas
  const t = inv.thirdPartyId
  const base = toNumber(inv.taxBase)
  const vat = toNumber(inv.vat)
  const total = toNumber(inv.total)
  const cost = round2(inv.lines.reduce((s, l) => s + (l.unitCost == null ? 0 : toNumber(l.unitCost) * toNumber(l.quantity)), 0))
  const lines: EntryLineInput[] = []
  let type = 'FV'
  if (inv.kind === 'FACTURA' || inv.kind === 'NOTA_DEBITO') {
    type = inv.kind === 'FACTURA' ? 'FV' : 'ND'
    lines.push({ accountCode: c.clientes, debit: total, thirdPartyId: t, description: inv.fullNumber })
    lines.push({ accountCode: c.ingresosVentas, credit: base, thirdPartyId: t })
    if (vat > 0) lines.push({ accountCode: c.ivaGenerado, credit: vat, thirdPartyId: t, taxBase: base, description: 'IVA generado' })
    if (inv.kind === 'FACTURA' && cost > 0) {
      lines.push({ accountCode: c.costoVentas, debit: cost, description: 'Costo de la mercancía vendida' })
      lines.push({ accountCode: c.inventario, credit: cost, description: 'Salida de inventario' })
    }
    // Pagos recibidos antes de facturar quedaron como anticipo: se cruzan contra la cuenta por cobrar.
    if (inv.kind === 'FACTURA' && inv.order) {
      const advance = await advancesBefore(tx, inv.order.id, inv.issueDate, cfg)
      const applied = round2(Math.min(advance, total))
      if (applied > 0) {
        lines.push({ accountCode: c.anticiposClientes, debit: applied, thirdPartyId: t, description: 'Cruce de anticipos' })
        lines.push({ accountCode: c.clientes, credit: applied, thirdPartyId: t, description: 'Cruce de anticipos' })
      }
    }
  } else {
    type = 'NC'
    lines.push({ accountCode: c.devolucionesVentas, debit: base, thirdPartyId: t, description: inv.fullNumber })
    if (vat > 0) lines.push({ accountCode: c.ivaGenerado, debit: vat, thirdPartyId: t, taxBase: base, description: 'IVA de la nota crédito' })
    lines.push({ accountCode: c.clientes, credit: total, thirdPartyId: t })
    if (cost > 0) {
      lines.push({ accountCode: c.inventario, debit: cost, description: 'Mercancía devuelta' })
      lines.push({ accountCode: c.costoVentas, credit: cost, description: 'Reverso del costo' })
    }
  }
  const e = await postEntry(tx, {
    type, date: inv.issueDate, description: `${type === 'FV' ? 'Factura' : type === 'NC' ? 'Nota crédito' : 'Nota débito'} ${inv.fullNumber}${inv.order ? ` · pedido ${inv.order.number}` : ''}`,
    lines, sourceType: inv.kind === 'FACTURA' ? 'FACTURA' : 'NOTA', sourceId: inv.id, sourceKey: `venta:${inv.id}`, documentRef: inv.fullNumber, actor,
  })
  await tx.salesInvoice.update({ where: { id: inv.id }, data: { journalEntryId: e.id } })
  return e
}

/** Pagos en dinero del pedido anteriores a la factura y posteriores al inicio de la contabilidad (quedaron en anticipos). */
async function advancesBefore(tx: Tx, orderId: string, issueDate: Date, cfg: ConfigContable) {
  const r = await tx.payment.aggregate({
    where: { orderId, paidAt: { lt: issueDate, gte: startOfDayBogota(cfg.fechaInicio) }, method: { notIn: NON_CASH_METHODS } },
    _sum: { amount: true },
  })
  return toNumber(r._sum.amount)
}

// ───────────── Recibos de caja ─────────────

/** Comprobante de un pago recibido: caja o bancos contra clientes (si ya hay factura) o anticipos. */
export async function postPayment(tx: Tx, paymentId: string, cfg: ConfigContable) {
  const p = await tx.payment.findUnique({ where: { id: paymentId }, include: { order: { select: { id: true, number: true, customerId: true, isHistorical: true } } } })
  if (!p || p.order.isHistorical || NON_CASH_METHODS.includes(p.method)) return null
  if (p.paidAt < startOfDayBogota(cfg.fechaInicio)) return null
  const c = cfg.cuentas
  const invoiced = await tx.salesInvoice.findFirst({ where: { orderId: p.orderId, kind: 'FACTURA', status: 'ACEPTADA', issueDate: { lte: p.paidAt } }, select: { thirdPartyId: true, fullNumber: true } })
  const thirdPartyId = invoiced?.thirdPartyId ?? (await thirdPartyForCustomer(tx, p.order.customerId))
  const amount = toNumber(p.amount)
  return postEntry(tx, {
    type: 'RC', date: p.paidAt, description: `Pago ${p.method} del pedido ${p.order.number}${invoiced ? ` · ${invoiced.fullNumber}` : ' (anticipo)'}`,
    lines: [
      { accountCode: p.method === 'Efectivo' ? c.caja : c.bancos, debit: amount, description: p.reference ?? p.method },
      { accountCode: invoiced ? c.clientes : c.anticiposClientes, credit: amount, thirdPartyId },
    ],
    sourceType: 'PAGO', sourceId: p.id, sourceKey: `pago:${p.id}`, documentRef: p.order.number, actor: { name: p.userName ?? 'Sistema' },
  })
}

// ───────────── Retenciones que nos practica el cliente ─────────────

export async function registerCustomerWithholding(invoiceId: string, w: { retefuente: number; reteiva: number; reteica: number; date?: Date }, actor: Actor) {
  const cfg = await getConfig()
  const total = round2(w.retefuente + w.reteiva + w.reteica)
  if (total <= 0) throw new AccountingError('Indique al menos un valor de retención.')
  return prisma.$transaction(async (tx) => {
    const inv = await tx.salesInvoice.findUnique({ where: { id: invoiceId }, select: { id: true, kind: true, status: true, orderId: true, fullNumber: true, thirdPartyId: true, taxBase: true, vat: true } })
    if (!inv || inv.kind !== 'FACTURA') throw new AccountingError('La factura no existe.', 404)
    if (inv.status !== 'ACEPTADA') throw new AccountingError('Solo se registran retenciones sobre facturas aceptadas.')
    if (!inv.orderId) throw new AccountingError('La factura no está asociada a un pedido.')
    const pay = await registerPayment(tx, inv.orderId, { amount: toMoney(total), method: 'Retención', reference: inv.fullNumber }, actor)
    await tx.salesInvoice.update({ where: { id: inv.id }, data: { withholdings: { increment: total } } })
    const c = cfg.cuentas
    const t = inv.thirdPartyId
    const e = await postEntry(tx, {
      type: 'RC', date: w.date ?? new Date(), description: `Retenciones practicadas por el cliente sobre ${inv.fullNumber}`,
      lines: [
        { accountCode: c.retefuenteSufrida, debit: w.retefuente, thirdPartyId: t, taxBase: toNumber(inv.taxBase) },
        { accountCode: c.reteivaSufrida, debit: w.reteiva, thirdPartyId: t, taxBase: toNumber(inv.vat) },
        { accountCode: c.reteicaSufrida, debit: w.reteica, thirdPartyId: t, taxBase: toNumber(inv.taxBase) },
        { accountCode: c.clientes, credit: total, thirdPartyId: t },
      ],
      sourceType: 'RETENCION', sourceId: inv.id, documentRef: inv.fullNumber, actor,
    })
    return { entry: e, paymentStatus: pay.paymentStatus, number: inv.fullNumber }
  })
}

// ───────────── Notas crédito ─────────────

export interface CreditNoteInput {
  concept: '2' | '3' | '4' | '5'
  reason: string
  /** Para conceptos distintos de anulación: base del ajuste sin IVA */
  amount?: number
  taxRate?: number
  /** Solo anulación: la mercancía regresa al inventario */
  returnGoods?: boolean
}

export async function issueCreditNote(invoiceId: string, input: CreditNoteInput, actor: Actor) {
  const now = new Date()
  const noteId = await prisma.$transaction(async (tx) => {
    const inv = await tx.salesInvoice.findUnique({ where: { id: invoiceId }, include: { lines: true, notes: { where: { kind: 'NOTA_CREDITO', status: { in: ['ACEPTADA', 'PENDIENTE'] } }, select: { total: true } } } })
    if (!inv || inv.kind !== 'FACTURA') throw new AccountingError('La factura no existe.', 404)
    if (inv.status !== 'ACEPTADA') throw new AccountingError('Solo se hacen notas crédito sobre facturas aceptadas.')
    await tx.$queryRaw`SELECT id FROM "SalesInvoice" WHERE id = ${inv.id} FOR UPDATE`
    const credited = round2(inv.notes.reduce((s, n) => s + toNumber(n.total), 0))
    const available = round2(toNumber(inv.total) - credited)
    let lines: Prisma.SalesInvoiceLineCreateWithoutInvoiceInput[]
    if (input.concept === '2') {
      if (credited > 0) throw new AccountingError('La factura ya tiene notas crédito: la anulación total ya no aplica. Use una nota por el saldo.')
      lines = inv.lines.map((l) => ({ productId: l.productId, sku: l.sku, description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, discountPct: l.discountPct, base: l.base, taxRate: l.taxRate, taxAmount: l.taxAmount, unitCost: input.returnGoods ? l.unitCost : null }))
    } else {
      const base = round2(input.amount ?? 0)
      const rate = input.taxRate ?? 19
      if (base <= 0) throw new AccountingError('Indique el valor de la nota (sin IVA).')
      const tax = round2((base * rate) / 100)
      if (base + tax > available + 0.5) throw new AccountingError(`La nota (${round2(base + tax)}) supera el saldo de la factura (${available}).`)
      lines = [{ description: `${NOTE_CONCEPTS[input.concept]}: ${input.reason}`.slice(0, 200), quantity: 1, unitPrice: base, base, taxRate: rate, taxAmount: tax }]
    }
    const base = round2(lines.reduce((s, l) => s + Number(l.base), 0))
    const vat = round2(lines.reduce((s, l) => s + Number(l.taxAmount ?? 0), 0))
    await tx.$queryRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext($1))::text AS ok`, 'cs360:nota-credito')
    const last = await tx.salesInvoice.aggregate({ where: { kind: 'NOTA_CREDITO', prefix: 'NC' }, _max: { number: true } })
    const number = (last._max.number ?? 0) + 1
    const note = await tx.salesInvoice.create({
      data: {
        kind: 'NOTA_CREDITO', prefix: 'NC', number, fullNumber: `NC${number}`, orderId: inv.orderId, thirdPartyId: inv.thirdPartyId, referenceId: inv.id,
        noteConcept: input.concept, noteReason: input.reason.slice(0, 300), issueDate: now, paymentForm: inv.paymentForm, subtotal: base, discount: 0, taxBase: base, vat, total: round2(base + vat),
        status: 'PENDIENTE', environment: inv.environment, provider: currentProvider(await integrationEnv()).id, createdById: actor.id, userName: actor.name, lines: { create: lines },
      },
      select: { id: true },
    })
    return note.id
  })
  const r = await transmit(noteId, actor)
  if (r.status === 'ACEPTADA') await afterCreditNote(noteId, input, actor)
  return r
}

/** Efectos de la nota aceptada: baja el saldo del pedido, devuelve mercancía y marca la factura anulada. */
async function afterCreditNote(noteId: string, input: CreditNoteInput, actor: Actor) {
  await prisma.$transaction(async (tx) => {
    const note = await tx.salesInvoice.findUniqueOrThrow({ where: { id: noteId }, include: { lines: true, reference: { select: { id: true, orderId: true } } } })
    const orderId = note.reference?.orderId
    if (orderId) {
      const o = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { total: true, paidAmount: true, number: true, warehouseId: true } })
      const balance = round2(toNumber(o.total) - toNumber(o.paidAmount))
      const apply = round2(Math.min(balance, toNumber(note.total)))
      if (apply > 0) await registerPayment(tx, orderId, { amount: toMoney(apply), method: 'Nota crédito', reference: note.fullNumber }, actor)
      if (input.concept === '2' && input.returnGoods) {
        // Bloquea el pedido: Bodega puede estar registrando la devolución. Solo entra lo que aún no había regresado.
        await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`
        const items = await tx.orderItem.findMany({ where: { orderId }, select: { id: true, productId: true, quantity: true, quantityReturned: true } })
        for (const l of note.lines) {
          if (!l.productId) continue
          const at = items.findIndex((i) => i.productId === l.productId && i.quantity === Math.round(toNumber(l.quantity)))
          if (at < 0) continue
          const [item] = items.splice(at, 1)
          const qty = item.quantity - item.quantityReturned
          if (qty <= 0) continue
          // Vuelve a la bodega que despachó, al mismo costo con que salió (el que reversa la nota en Contabilidad).
          await adjustStock(tx, { productId: l.productId, warehouseId: o.warehouseId, delta: qty, type: 'DEVOLUCION', reason: `Devolución por ${note.fullNumber}`, documentRef: note.fullNumber, orderId, unitCost: l.unitCost }, actor)
          await tx.orderItem.update({ where: { id: item.id }, data: { quantityReturned: { increment: qty } } })
        }
      }
    }
    if (input.concept === '2' && note.reference) await tx.salesInvoice.update({ where: { id: note.reference.id }, data: { status: 'ANULADA' } })
  })
}

export { periodOf }
