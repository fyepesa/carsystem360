// Pruebas de concurrencia contra un PostgreSQL real (las condiciones de carrera no se ven con mocks).
// Se ejecutan solo si existe TEST_DATABASE_URL, una base DESECHABLE: el esquema se recrea desde cero.
//   TEST_DATABASE_URL=postgresql://postgres@localhost:5432/cs360_test yarn test tests/concurrencia.test.ts
// Nunca apunte esta variable a Supabase ni a otra base con datos.
import { execSync } from 'node:child_process'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Prisma, PrismaClient } from '@prisma/client'
import { nextCode } from '../lib/api'
import { FlowError, cancelOrder, dispatchOrder, receivePurchaseOrder, registerPayment, reserveOrderItems, toMoney } from '../lib/stock'
import { QuoteFlowError, convertQuotation } from '../lib/quote-close'
import { LOGIN_LIMITS, loginBlocked, recordLoginFailure } from '../lib/login-guard'
import { nextSerial } from '../lib/consecutivos'
import { CreditWarning, checkCredit } from '../lib/credito'

const url = process.env.TEST_DATABASE_URL
const withPool = (u: string) => `${u}${u.includes('?') ? '&' : '?'}connection_limit=20&pool_timeout=30`

describe.skipIf(!url)('Concurrencia (PostgreSQL real)', () => {
  let db: PrismaClient
  let actor: { id: string; name: string }
  let categoryId: string
  let supplierId: string
  let seq = 0

  beforeAll(async () => {
    if (/supabase|pooler/i.test(url!)) throw new Error('TEST_DATABASE_URL debe ser una base local desechable, no Supabase.')
    execSync('npx prisma db push --force-reset --skip-generate', { env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }, stdio: 'pipe' })
    db = new PrismaClient({ datasourceUrl: withPool(url!) })
    await db.role.create({ data: { code: 'ADMIN', name: 'Administrador' } })
    const u = await db.user.create({ data: { email: 'prueba@cs360.test', name: 'Prueba', roleCode: 'ADMIN' } })
    actor = { id: u.id, name: 'Prueba' }
    categoryId = (await db.productCategory.create({ data: { name: 'Frenos' } })).id
    supplierId = (await db.supplier.create({ data: { name: 'Proveedor prueba' } })).id
  }, 120_000)

  afterAll(async () => {
    await db?.$disconnect()
  })

  beforeEach(() => {
    seq++
  })

  const product = (stockOnHand: number, stockReserved = 0) =>
    db.product.create({ data: { sku: `SKU-${seq}-${Math.random().toString(36).slice(2, 7)}`, name: 'Pastilla de freno', categoryId, price: 100_000, cost: 60_000, stockOnHand, stockReserved } })

  /** Lo mismo que hace POST /api/pedidos: crea el pedido y reserva, todo en una transacción. */
  const sell = (productId: string, quantity: number) =>
    db.$transaction(async (tx) => {
      const codes = await tx.order.findMany({ select: { number: true } })
      const order = await tx.order.create({
        data: {
          number: `${nextCode(codes.map((o) => o.number), 'PED-', 4)}-${Math.random().toString(36).slice(2, 8)}`, date: new Date(), status: 'CONFIRMADO', total: 100_000 * quantity,
          items: { create: [{ productId, description: 'Pastilla', quantity, unitPrice: 100_000, lineTotal: 100_000 * quantity }] },
        },
        select: { id: true, number: true, items: { select: { id: true, productId: true, quantity: true } } },
      })
      await reserveOrderItems(tx, order, actor)
      return order
    })

  const settle = <T>(ps: Promise<T>[]) => Promise.allSettled(ps)
  const ok = (r: PromiseSettledResult<unknown>[]) => r.filter((x) => x.status === 'fulfilled').length
  const rejectedWith = (r: PromiseSettledResult<unknown>[], cls: new (...a: never[]) => Error) =>
    r.filter((x) => x.status === 'rejected' && (x as PromiseRejectedResult).reason instanceof cls).length

  it('1. Doce ventas simultáneas de 1 unidad con 5 en stock: se venden exactamente 5, nunca más', async () => {
    const p = await product(5)
    const r = await settle(Array.from({ length: 12 }, () => sell(p.id, 1)))
    expect(ok(r)).toBe(5)
    expect(rejectedWith(r, FlowError)).toBe(7)
    const after = await db.product.findUniqueOrThrow({ where: { id: p.id } })
    expect(after.stockReserved).toBe(5)
    expect(await db.stockReservation.aggregate({ where: { productId: p.id, status: 'ACTIVA' }, _sum: { quantity: true } })).toEqual({ _sum: { quantity: 5 } })
    // Las ventas rechazadas no dejan pedidos huérfanos: la transacción completa se revirtió.
    expect(await db.order.count({ where: { items: { some: { productId: p.id } } } })).toBe(5)
  })

  it('2. Dos ventas de 3 unidades con 5 en stock: pasa una sola', async () => {
    const p = await product(5)
    const r = await settle([sell(p.id, 3), sell(p.id, 3)])
    expect(ok(r)).toBe(1)
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).stockReserved).toBe(3)
  })

  it('3. Cinco despachos simultáneos del mismo pedido descuentan el stock una sola vez', async () => {
    const p = await product(10)
    const order = await sell(p.id, 4)
    const r = await settle(Array.from({ length: 5 }, () => db.$transaction((tx) => dispatchOrder(tx, order.id, actor))))
    expect(ok(r)).toBe(1)
    expect(rejectedWith(r, FlowError)).toBe(4)
    const after = await db.product.findUniqueOrThrow({ where: { id: p.id } })
    expect(after.stockOnHand).toBe(6)
    expect(after.stockReserved).toBe(0)
    expect(await db.inventoryMovement.count({ where: { orderId: order.id, type: 'SALIDA' } })).toBe(1)
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('DESPACHADO')
  })

  it('4. Despachar y cancelar a la vez: gana uno solo y el inventario queda cuadrado', async () => {
    for (let i = 0; i < 5; i++) {
      const p = await product(10)
      const order = await sell(p.id, 2)
      const r = await settle([
        db.$transaction((tx) => dispatchOrder(tx, order.id, actor)),
        db.$transaction((tx) => cancelOrder(tx, order.id, 'Cliente desistió', actor)),
      ])
      expect(ok(r)).toBe(1)
      const o = await db.order.findUniqueOrThrow({ where: { id: order.id } })
      const after = await db.product.findUniqueOrThrow({ where: { id: p.id } })
      expect(after.stockReserved).toBe(0)
      expect(after.stockOnHand).toBe(o.status === 'DESPACHADO' ? 8 : 10)
    }
  })

  it('5. El despacho no consume reservas de otros pedidos', async () => {
    const p = await product(5)
    const a = await sell(p.id, 2)
    await sell(p.id, 3)
    await db.$transaction((tx) => dispatchOrder(tx, a.id, actor))
    const after = await db.product.findUniqueOrThrow({ where: { id: p.id } })
    expect(after.stockOnHand).toBe(3)
    expect(after.stockReserved).toBe(3) // la reserva del segundo pedido sigue intacta
  })

  it('6. Recibir la misma orden de compra cinco veces a la vez ingresa la mercancía una sola vez', async () => {
    const p = await product(1)
    const po = await db.purchaseOrder.create({
      data: { number: `OC-${seq}`, supplierId, status: 'ENVIADA', items: { create: [{ productId: p.id, quantity: 20, unitCost: 60_000 }] } },
    })
    const r = await settle(Array.from({ length: 5 }, () => db.$transaction((tx) => receivePurchaseOrder(tx, po.id, actor))))
    expect(ok(r)).toBe(1)
    expect(rejectedWith(r, FlowError)).toBe(4)
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).stockOnHand).toBe(21)
    expect(await db.inventoryMovement.count({ where: { purchaseOrderId: po.id, type: 'ENTRADA' } })).toBe(1)
  })

  it('7. Diez pagos simultáneos de 20.000 sobre un pedido de 100.000: se aceptan 5 y el saldo cuadra', async () => {
    const order = await db.order.create({ data: { number: `PED-PAGO-${seq}`, date: new Date(), status: 'CONFIRMADO', total: 100_000 } })
    const r = await settle(Array.from({ length: 10 }, (_, i) => db.$transaction((tx) => registerPayment(tx, order.id, { amount: toMoney(20_000), method: 'EFECTIVO', reference: `R${i}` }, actor))))
    expect(ok(r)).toBe(5)
    expect(rejectedWith(r, FlowError)).toBe(5)
    const o = await db.order.findUniqueOrThrow({ where: { id: order.id } })
    const sum = await db.payment.aggregate({ where: { orderId: order.id }, _sum: { amount: true } })
    expect(o.paidAmount.toString()).toBe('100000')
    expect(sum._sum.amount?.toString()).toBe('100000') // ningún pago perdido ni duplicado
    expect(o.paymentStatus).toBe('PAGADO')
  })

  it('8. Pagos con centavos se suman en decimal exacto (sin errores de coma flotante)', async () => {
    const order = await db.order.create({ data: { number: `PED-CENT-${seq}`, date: new Date(), status: 'CONFIRMADO', total: new Prisma.Decimal('0.30') } })
    await db.$transaction((tx) => registerPayment(tx, order.id, { amount: toMoney(0.1), method: 'EFECTIVO' }, actor))
    await db.$transaction((tx) => registerPayment(tx, order.id, { amount: toMoney(0.2), method: 'EFECTIVO' }, actor))
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).paidAmount.toString()).toBe('0.3')
  })

  it('9. Si algo falla después de sumar el pago, no queda ni el pago ni el saldo (todo o nada)', async () => {
    const order = await db.order.create({ data: { number: `PED-ATOM-${seq}`, date: new Date(), status: 'CONFIRMADO', total: 50_000 } })
    await expect(
      db.$transaction(async (tx) => {
        await registerPayment(tx, order.id, { amount: toMoney(10_000), method: 'EFECTIVO' }, actor)
        throw new Error('falla simulada después del pago')
      }),
    ).rejects.toThrow('falla simulada')
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).paidAmount.toString()).toBe('0')
    expect(await db.payment.count({ where: { orderId: order.id } })).toBe(0)
  })

  it('10. Un pago que llega mientras se cancela el pedido no queda registrado sobre un pedido cancelado', async () => {
    const p = await product(5)
    const order = await sell(p.id, 1)
    const r = await settle([
      db.$transaction((tx) => cancelOrder(tx, order.id, 'Anulado', actor)),
      db.$transaction((tx) => registerPayment(tx, order.id, { amount: toMoney(10_000), method: 'EFECTIVO' }, actor)),
    ])
    const o = await db.order.findUniqueOrThrow({ where: { id: order.id } })
    const payments = await db.payment.count({ where: { orderId: order.id } })
    expect(o.status).toBe('CANCELADO')
    // O el pago llegó antes de cancelar (queda registrado y visible), o llegó después y se rechazó.
    expect(o.paidAmount.toString()).toBe(payments === 1 ? '10000' : '0')
    expect(ok(r)).toBeGreaterThanOrEqual(1)
  })

  it('11. Convertir la misma cotización dos veces a la vez genera un solo pedido y una sola reserva', async () => {
    const p = await product(10)
    const q = await db.quotation.create({
      data: { number: `COT-${seq}`, date: new Date(), channel: 'WhatsApp', status: 'ACEPTADA', total: 200_000, items: { create: [{ productId: p.id, description: 'Pastilla', quantity: 2, unitPrice: 100_000, lineTotal: 200_000 }] } },
    })
    const r = await settle([1, 2].map(() => db.$transaction((tx) => convertQuotation(tx, q.id, actor, 'ACEPTADA'))))
    expect(ok(r)).toBe(1)
    expect(r.some((x) => x.status === 'rejected' && ((x as PromiseRejectedResult).reason instanceof QuoteFlowError || String((x as PromiseRejectedResult).reason).includes('Unique')))).toBe(true)
    expect(await db.order.count({ where: { quotationId: q.id } })).toBe(1)
    expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).stockReserved).toBe(2)
  })

  it('12. Login: tras 10 intentos fallidos la cuenta se bloquea 15 min, aunque cambie la IP', async () => {
    const email = `victima-${seq}@cs360.test`
    for (let i = 0; i < LOGIN_LIMITS.accountMaxFailures; i++) {
      expect(await loginBlocked(db, email, `10.0.${seq}.${i}`)).toBeNull()
      await recordLoginFailure(db, email, `10.0.${seq}.${i}`)
    }
    const wait = await loginBlocked(db, email, '203.0.113.99')
    expect(wait).not.toBeNull()
    expect(wait!).toBeGreaterThan(800)
    expect(wait!).toBeLessThanOrEqual(900)
    // Otra cuenta no se ve afectada.
    expect(await loginBlocked(db, `otra-${seq}@cs360.test`, '203.0.113.100')).toBeNull()
  })

  it('13. Login: más de 10 intentos por minuto desde una misma IP se bloquean', async () => {
    const ip = `198.51.100.${seq}`
    const results: (number | null)[] = []
    for (let i = 0; i < LOGIN_LIMITS.ipMax + 2; i++) results.push(await loginBlocked(db, `user${i}-${seq}@cs360.test`, ip))
    expect(results.slice(0, LOGIN_LIMITS.ipMax).every((x) => x === null)).toBe(true)
    expect(results.slice(LOGIN_LIMITS.ipMax).every((x) => x !== null)).toBe(true)
  })
  it('14. Veinte clientes creados a la vez reciben veinte consecutivos distintos y seguidos', async () => {
    const before = await db.$transaction((tx) => nextSerial(tx, 'cliente'))
    const start = Number(before.slice(1))
    const r = await settle(
      Array.from({ length: 20 }, (_, i) =>
        db.$transaction(async (tx) => {
          const code = await nextSerial(tx, 'cliente')
          return tx.customer.create({ data: { code, name: `Cliente ${i}`, type: 'PARTICULAR' }, select: { code: true } })
        }),
      ),
    )
    expect(ok(r)).toBe(20)
    const codes = r.map((x) => (x as PromiseFulfilledResult<{ code: string }>).value.code).sort()
    expect(new Set(codes).size).toBe(20)
    expect(codes[0]).toBe(before)
    expect(codes[19]).toBe(`C${String(start + 19).padStart(3, '0')}`)
  })

  it('15. Crédito: avisa sobre cupo y mora, deja pasar con confirmación y el pedido guarda el costo de venta', async () => {
    const p = await product(10)
    const c = await db.customer.create({ data: { code: `CR-${seq}`, name: 'Taller Crédito', type: 'TALLER', creditLimit: 300_000, creditDays: 30 } })
    await db.order.create({ data: { number: `PED-CR-${seq}`, date: new Date(), customerId: c.id, status: 'CONFIRMADO', total: 250_000, paymentStatus: 'PENDIENTE' } })
    await expect(checkCredit(db, c.id, 100_000, false)).rejects.toBeInstanceOf(CreditWarning)
    expect((await checkCredit(db, c.id, 40_000, false))?.warning).toBe(false)
    expect((await checkCredit(db, c.id, 100_000, true))?.exceedsLimit).toBe(true)

    const q = await db.quotation.create({
      data: { number: `COT-CR-${seq}`, date: new Date(), customerId: c.id, channel: 'WhatsApp', status: 'ACEPTADA', total: 200_000, items: { create: [{ productId: p.id, description: 'Pastilla', quantity: 2, unitPrice: 100_000, lineTotal: 200_000 }] } },
    })
    await expect(db.$transaction((tx) => convertQuotation(tx, q.id, actor, 'ACEPTADA'))).rejects.toBeInstanceOf(CreditWarning)
    expect(await db.order.count({ where: { quotationId: q.id } })).toBe(0)
    const order = await db.$transaction((tx) => convertQuotation(tx, q.id, actor, 'ACEPTADA', { confirmarCredito: true }))
    const item = await db.orderItem.findFirstOrThrow({ where: { orderId: order.id } })
    expect(item.unitCost?.toString()).toBe('60000')
    expect(order.number).toMatch(/^PED-\d{4}$/)
  })
})
