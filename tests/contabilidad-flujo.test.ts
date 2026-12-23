// Flujo contable completo contra un PostgreSQL real y DESECHABLE (nunca Supabase):
// pago antes de facturar (anticipo) → factura electrónica simulada → retenciones del cliente → nota crédito con
// devolución → factura de proveedor con retenciones → pago → informes cuadrados → cierre de periodo y anual.
// Usa su propia base (<TEST_DATABASE_URL>_contab) para no chocar con la prueba de concurrencia.
import { execSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '@prisma/client'

const baseUrl = process.env.TEST_DATABASE_URL

function withDb(u: string, name: string) {
  const url = new URL(u)
  url.pathname = `/${name}`
  return url.toString()
}

describe.skipIf(!baseUrl)('Contabilidad: flujo completo (PostgreSQL real)', () => {
  let db: PrismaClient
  let L: {
    ventas: typeof import('../lib/contabilidad/ventas')
    cxp: typeof import('../lib/contabilidad/cxp')
    informes: typeof import('../lib/contabilidad/informes')
    cierres: typeof import('../lib/contabilidad/cierres')
    sync: typeof import('../lib/contabilidad/sincronizar')
    asientos: typeof import('../lib/contabilidad/asientos')
    config: typeof import('../lib/contabilidad/config')
    stock: typeof import('../lib/stock')
  }
  const actor = { id: '', name: 'Contador prueba' }
  let productId: string
  let supplierId: string
  let customerId: string

  beforeAll(async () => {
    if (/supabase|pooler/i.test(baseUrl!)) throw new Error('TEST_DATABASE_URL debe ser una base local desechable, no Supabase.')
    const dbName = `${new URL(baseUrl!).pathname.slice(1) || 'cs360'}_contab`
    const admin = new PrismaClient({ datasourceUrl: baseUrl })
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`)
    await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`)
    await admin.$disconnect()
    const url = withDb(baseUrl!, dbName)
    execSync('npx prisma db push --skip-generate', { env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }, stdio: 'pipe' })
    process.env.DATABASE_URL = url
    db = new PrismaClient({ datasourceUrl: url })
    L = {
      ventas: await import('../lib/contabilidad/ventas'), cxp: await import('../lib/contabilidad/cxp'), informes: await import('../lib/contabilidad/informes'),
      cierres: await import('../lib/contabilidad/cierres'), sync: await import('../lib/contabilidad/sincronizar'), asientos: await import('../lib/contabilidad/asientos'),
      config: await import('../lib/contabilidad/config'), stock: await import('../lib/stock'),
    }
    await db.role.create({ data: { code: 'ADMIN', name: 'Administrador' } })
    actor.id = (await db.user.create({ data: { email: 'contador@cs360.test', name: 'Contador prueba', roleCode: 'ADMIN' } })).id
    await L.asientos.ensureSetup(db)
    // Empresa agente de retención; contabiliza desde el 1 de enero de 2026.
    await L.config.saveJson(L.config.EMPRESA_KEY, { ...L.config.EMPRESA_DEFAULT, razonSocial: 'Autopartes Prueba SAS', nit: '900123456', dv: '8', esAgenteRetencion: true }, 'prueba')
    await L.config.saveJson(L.config.CONFIG_KEY, { fechaInicio: '2026-01-01', uvt: 52374, diasCreditoProveedor: 30, cuentas: {} }, 'prueba')
    const now = new Date()
    await db.invoiceResolution.create({ data: { documentKind: 'FACTURA', resolutionNumber: '18760000001', prefix: 'SETP', rangeFrom: 990000000, rangeTo: 995000000, nextNumber: 990000000, validFrom: new Date(now.getTime() - 86_400_000 * 30), validTo: new Date(now.getTime() + 86_400_000 * 300), technicalKey: 'clave-tecnica-de-prueba' } })
    const cat = await db.productCategory.create({ data: { name: 'Frenos' } })
    supplierId = (await db.supplier.create({ data: { name: 'Frenos del Valle', taxId: '800197268-4' } })).id
    productId = (await db.product.create({ data: { sku: 'PF-1', name: 'Pastilla de freno', categoryId: cat.id, price: 100_000, cost: 60_000, taxRate: 19, stockOnHand: 10, supplierId } })).id
    customerId = (await db.customer.create({ data: { code: 'C001', name: 'Taller El Pistón', type: 'TALLER', documentType: 'NIT', documentNumber: '860002964' } })).id
  }, 180_000)

  afterAll(async () => {
    await db?.$disconnect()
    const { prisma } = await import('../lib/db')
    await prisma.$disconnect()
  })

  async function order(qty: number) {
    return db.order.create({
      data: {
        number: `PED-${Math.random().toString(36).slice(2, 8)}`, date: new Date(), customerId, status: 'DESPACHADO', subtotal: 100_000 * qty, tax: 19_000 * qty, total: 119_000 * qty,
        items: { create: [{ productId, description: 'Pastilla de freno', quantity: qty, unitPrice: 100_000, lineTotal: 100_000 * qty, unitCost: 60_000, quantityDelivered: qty }] },
      },
    })
  }

  const balanceOf = async (code: string) => {
    const r = await db.journalLine.aggregate({ where: { account: { code }, entry: { status: 'CONTABILIZADO' } }, _sum: { debit: true, credit: true } })
    return Number(r._sum.debit ?? 0) - Number(r._sum.credit ?? 0)
  }

  it('1. Pago antes de facturar queda como anticipo y la factura lo cruza', async () => {
    const o = await order(2)
    await db.$transaction((tx) => L.stock.registerPayment(tx, o.id, { amount: L.stock.toMoney(50_000), method: 'Efectivo' }, actor))
    const s1 = await L.sync.syncPending(actor)
    expect(s1.pagos).toBe(1)
    expect(await balanceOf('280505')).toBe(-50_000)

    const r = await L.ventas.issueInvoiceFromOrder(o.id, { paymentForm: 'CREDITO', dueDays: 30 }, actor)
    expect(r.status).toBe('ACEPTADA')
    expect(r.number).toBe('SETP990000000')
    const inv = await db.salesInvoice.findUniqueOrThrow({ where: { id: r.id }, include: { thirdParty: true } })
    expect(inv.cufe).toMatch(/^[0-9a-f]{96}$/)
    expect(inv.thirdParty.documentNumber).toBe('860002964')
    expect(inv.thirdParty.dv).toBe('4')
    expect(Number(inv.total)).toBe(238_000)
    expect(await balanceOf('280505')).toBe(0) // anticipo cruzado
    expect(await balanceOf('130505')).toBe(238_000 - 50_000)
    expect(await balanceOf('2408')).toBe(-38_000)
    expect(await balanceOf('6135')).toBe(120_000)
    // No se factura dos veces el mismo pedido
    await expect(L.ventas.issueInvoiceFromOrder(o.id, { paymentForm: 'CONTADO' }, actor)).rejects.toThrow(/ya tiene la factura/)
  })

  it('2. Facturas simultáneas de pedidos distintos reciben números distintos y consecutivos', async () => {
    const orders = await Promise.all([order(1), order(1), order(1), order(1)])
    const r = await Promise.all(orders.map((o) => L.ventas.issueInvoiceFromOrder(o.id, { paymentForm: 'CONTADO' }, actor)))
    const nums = r.map((x) => Number(x.number.replace('SETP', ''))).sort()
    expect(new Set(nums).size).toBe(4)
    expect(nums).toEqual([990000001, 990000002, 990000003, 990000004])
  })

  it('3. Retenciones del cliente bajan el saldo del pedido y quedan como anticipo de impuestos', async () => {
    const inv = await db.salesInvoice.findFirstOrThrow({ where: { number: 990000000 } })
    const r = await L.ventas.registerCustomerWithholding(inv.id, { retefuente: 5_000, reteiva: 0, reteica: 1_932 }, actor)
    expect(r.entry.type).toBe('RC')
    expect(await balanceOf('135515')).toBe(5_000)
    expect(await balanceOf('135518')).toBe(1_932)
    const o = await db.order.findUniqueOrThrow({ where: { id: inv.orderId! } })
    expect(Number(o.paidAmount)).toBe(50_000 + 6_932)
  })

  it('4. Nota crédito de anulación con devolución: revierte ingreso, IVA y costo, y la mercancía vuelve', async () => {
    const inv = await db.salesInvoice.findFirstOrThrow({ where: { number: 990000001 } })
    const before = await db.product.findUniqueOrThrow({ where: { id: productId } })
    const r = await L.ventas.issueCreditNote(inv.id, { concept: '2', reason: 'Cliente devolvió la pastilla', returnGoods: true }, actor)
    expect(r.status).toBe('ACEPTADA')
    expect(r.number).toBe('NC1')
    expect((await db.salesInvoice.findUniqueOrThrow({ where: { id: inv.id } })).status).toBe('ANULADA')
    expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stockOnHand).toBe(before.stockOnHand + 1)
    const nc = await db.journalEntry.findFirstOrThrow({ where: { type: 'NC' }, include: { lines: { include: { account: true } } } })
    const sum = (code: string) => nc.lines.filter((l) => l.account.code === code).reduce((s, l) => s + Number(l.debit) - Number(l.credit), 0)
    expect(sum('4175')).toBe(100_000)
    expect(sum('2408')).toBe(19_000)
    expect(sum('1435')).toBe(60_000)
    expect(sum('6135')).toBe(-60_000)
    await expect(L.ventas.issueCreditNote(inv.id, { concept: '2', reason: 'otra vez' }, actor)).rejects.toThrow(/aceptadas/)
  })

  it('4b. Si Bodega ya recibió parte de la devolución, la nota crédito solo ingresa lo que falta', async () => {
    const o = await order(3)
    const inv = await L.ventas.issueInvoiceFromOrder(o.id, { paymentForm: 'CONTADO' }, actor)
    const item = await db.orderItem.findFirstOrThrow({ where: { orderId: o.id } })
    const before = (await db.product.findUniqueOrThrow({ where: { id: productId } })).stockOnHand
    await db.$transaction((tx) => L.stock.returnOrder(tx, o.id, { lines: [{ id: item.id, quantity: 2, seen: 0 }], reason: 'Referencia equivocada', damaged: false }, actor))
    await L.ventas.issueCreditNote(inv.id, { concept: '2', reason: 'Devolución', returnGoods: true }, actor)
    expect((await db.product.findUniqueOrThrow({ where: { id: productId } })).stockOnHand).toBe(before + 3)
    expect((await db.orderItem.findUniqueOrThrow({ where: { id: item.id } })).quantityReturned).toBe(3)
  })

  it('5. Factura de proveedor: IVA descontable, retención 2,5 % y pago con egreso', async () => {
    const po = await db.purchaseOrder.create({ data: { number: 'OC-0001', supplierId, status: 'RECIBIDA', receivedAt: new Date(), items: { create: [{ productId, quantity: 20, quantityReceived: 20, unitCost: 60_000 }] } } })
    const pi = await L.cxp.createPurchaseInvoice({ supplierId, purchaseOrderId: po.id, supplierNumber: 'FV-889', issueDate: new Date(), concept: 'INVENTARIO', vatRate: 19 }, actor)
    expect(Number(pi.total)).toBe(1_200_000 + 228_000 - 30_000)
    expect(pi.liquidation.withholdings.map((w) => w.code)).toEqual(['RF-COMPRAS'])
    expect(await balanceOf('236540')).toBe(-30_000)
    await expect(L.cxp.createPurchaseInvoice({ supplierId, purchaseOrderId: po.id, supplierNumber: 'FV-890', issueDate: new Date(), concept: 'INVENTARIO', vatRate: 19 }, actor)).rejects.toThrow(/ya tiene registrada/)
    // Dos pagos simultáneos por el total: solo uno pasa.
    const r = await Promise.allSettled([L.cxp.paySupplier(pi.id, { amount: 1_398_000, method: 'Transferencia' }, actor), L.cxp.paySupplier(pi.id, { amount: 1_398_000, method: 'Transferencia' }, actor)])
    expect(r.filter((x) => x.status === 'fulfilled').length).toBe(1)
    expect((await db.purchaseInvoice.findUniqueOrThrow({ where: { id: pi.id } })).status).toBe('PAGADA')
    expect(await balanceOf('220505')).toBe(0)
  })

  it('6. Todos los comprobantes cuadran y el balance de prueba también', async () => {
    const entries = await db.journalEntry.findMany({ include: { lines: true } })
    for (const e of entries) {
      const d = e.lines.reduce((s, l) => s + Number(l.debit), 0)
      const c = e.lines.reduce((s, l) => s + Number(l.credit), 0)
      expect(Math.abs(d - c), `${e.type}-${e.number}`).toBeLessThan(0.005)
    }
    const { from, to } = L.informes.rangeFromQuery('2026-01-01', '2027-12-31')
    const tb = await L.informes.trialBalanceReport(from, to)
    expect(tb.totals.debit).toBe(tb.totals.credit)
    const fs = await L.informes.financialStatements(from, to)
    // Sin saldos iniciales el activo es igual a pasivo + utilidad (no hay capital): la ecuación debe cuadrar.
    expect(fs.situacion.cuadra).toBe(true)
    const vat = await L.informes.vatSummary(from, to, '2408', '2408')
    expect(vat.generado).toBe(38_000 + 4 * 19_000 + 57_000)
    expect(vat.devoluciones).toBe(19_000 + 57_000)
    expect(vat.descontable).toBe(228_000)
  })

  it('7. Periodo cerrado bloquea comprobantes; el cierre anual deja los resultados en cero', async () => {
    const past = new Date('2026-03-15T12:00:00-05:00')
    await L.cierres.closePeriod('2026-03', actor)
    await expect(db.$transaction((tx) => L.asientos.postEntry(tx, { type: 'CC', date: past, description: 'x', lines: [{ accountCode: '110505', debit: 1 }, { accountCode: '4295', credit: 1 }] }))).rejects.toThrow(/cerrado/)
    await L.cierres.reopenPeriod('2026-03')
    await db.$transaction((tx) => L.asientos.postEntry(tx, { type: 'CC', date: past, description: 'Ingreso diverso', lines: [{ accountCode: '110505', debit: 1000 }, { accountCode: '4295', credit: 1000 }], actor }))

    const year = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date()).slice(0, 4))
    const ci = await L.cierres.closeYear(year, actor)
    expect(ci.created).toBe(true)
    const again = await L.cierres.closeYear(year, actor)
    expect(again.created).toBe(false)
    for (const p of ['4', '5', '6']) {
      const r = await db.journalLine.aggregate({ where: { account: { code: { startsWith: p } }, entry: { status: 'CONTABILIZADO' } }, _sum: { debit: true, credit: true } })
      expect(Number(r._sum.debit ?? 0) - Number(r._sum.credit ?? 0), `clase ${p}`).toBeCloseTo(0, 2)
    }
    // Ventas netas 500.000 − costo 300.000 + diverso 1.000 = 201.000 de utilidad
    expect(await balanceOf('3605')).toBe(-201_000)
  })

  it('8. No se registra en una cuenta con subcuentas ni sin tercero cuando la cuenta lo exige', async () => {
    await expect(db.$transaction((tx) => L.asientos.postEntry(tx, { type: 'CC', date: new Date(), description: 'x', lines: [{ accountCode: '1105', debit: 1 }, { accountCode: '4295', credit: 1 }] }))).rejects.toThrow(/subcuentas/)
    await expect(db.$transaction((tx) => L.asientos.postEntry(tx, { type: 'CC', date: new Date(), description: 'x', lines: [{ accountCode: '130505', debit: 1 }, { accountCode: '4295', credit: 1 }] }))).rejects.toThrow(/exige tercero/)
  })
})
