// Multibodega y costo promedio contra un PostgreSQL real y DESECHABLE (nunca Supabase).
// Usa su propia base (<TEST_DATABASE_URL>_bodegas) para correr en paralelo con las otras pruebas de base de datos.
import { execSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '@prisma/client'
import { FlowError, adjustStock, applyStock, cancelOrder, dispatchOrder, mainWarehouseId, receivePurchaseOrder, reserveOrderItems, transferStock } from '../lib/stock'
import { postInventoryAdjustment } from '../lib/contabilidad/inventario'
import { CUENTAS_DEFAULT } from '../lib/contabilidad/config'
import { ensureSetup } from '../lib/contabilidad/asientos'

const baseUrl = process.env.TEST_DATABASE_URL

function withDb(u: string, name: string) {
  const url = new URL(u)
  url.pathname = `/${name}`
  return url.toString()
}

describe.skipIf(!baseUrl)('Multibodega y costo promedio (PostgreSQL real)', () => {
  let db: PrismaClient
  let actor: { id: string; name: string }
  let categoryId: string
  let supplierId: string
  let main: string
  let norte: string
  let sur: string
  let n = 0

  beforeAll(async () => {
    if (/supabase|pooler/i.test(baseUrl!)) throw new Error('TEST_DATABASE_URL debe ser una base local desechable, no Supabase.')
    const dbName = `${new URL(baseUrl!).pathname.slice(1) || 'cs360'}_bodegas`
    const admin = new PrismaClient({ datasourceUrl: baseUrl })
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`)
    await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`)
    await admin.$disconnect()
    const url = withDb(baseUrl!, dbName)
    execSync('npx prisma db push --skip-generate', { env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }, stdio: 'pipe' })
    db = new PrismaClient({ datasourceUrl: `${url}${url.includes('?') ? '&' : '?'}connection_limit=20&pool_timeout=30` })
    await db.role.create({ data: { code: 'ADMIN', name: 'Administrador' } })
    actor = { id: (await db.user.create({ data: { email: 'bodega@cs360.test', name: 'Bodega prueba', roleCode: 'ADMIN' } })).id, name: 'Bodega prueba' }
    categoryId = (await db.productCategory.create({ data: { name: 'Frenos' } })).id
    supplierId = (await db.supplier.create({ data: { name: 'Proveedor prueba' } })).id
    main = await db.$transaction((tx) => mainWarehouseId(tx))
    norte = (await db.warehouse.create({ data: { code: 'NORTE', name: 'Bodega norte' } })).id
    sur = (await db.warehouse.create({ data: { code: 'SUR', name: 'Bodega sur' } })).id
  }, 180_000)

  afterAll(async () => {
    await db?.$disconnect()
  })

  /** Producto "de antes" (stock solo en Product, sin filas por bodega), como quedan los datos sin migrar. */
  const legacyProduct = (stockOnHand: number, cost: number | null = 60_000) =>
    db.product.create({ data: { sku: `MB-${++n}`, name: 'Disco de freno', categoryId, price: 100_000, cost, stockOnHand } })

  /** Producto con existencias repartidas por bodega. */
  async function product(stock: Record<string, number>, cost: number | null = 60_000) {
    const p = await db.product.create({ data: { sku: `MB-${++n}`, name: 'Pastilla de freno', categoryId, price: 100_000, cost, stockOnHand: 0 } })
    for (const [w, q] of Object.entries(stock)) if (q) await db.$transaction((tx) => applyStock(tx, p.id, [{ warehouseId: w, onHand: q }]))
    return p
  }

  const sell = (productId: string, quantity: number, warehouseId: string) =>
    db.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: { number: `PED-MB-${++n}-${Math.random().toString(36).slice(2, 7)}`, date: new Date(), status: 'CONFIRMADO', total: 100_000 * quantity, items: { create: [{ productId, description: 'Pastilla', quantity, unitPrice: 100_000, lineTotal: 100_000 * quantity }] } },
        select: { id: true, number: true, items: { select: { id: true, productId: true, quantity: true } } },
      })
      await reserveOrderItems(tx, order, actor, warehouseId)
      return order
    })

  const stockOf = async (productId: string, warehouseId: string) =>
    (await db.warehouseStock.findUnique({ where: { warehouseId_productId: { warehouseId, productId } } })) ?? { onHand: 0, reserved: 0 }

  /** Invariante: el total del producto es la suma de sus bodegas y ninguna bodega queda negativa ni sobre-reservada. */
  async function expectConsistent(productId: string) {
    const p = await db.product.findUniqueOrThrow({ where: { id: productId }, include: { warehouseStocks: true } })
    expect(p.stockOnHand).toBe(p.warehouseStocks.reduce((s, w) => s + w.onHand, 0))
    expect(p.stockReserved).toBe(p.warehouseStocks.reduce((s, w) => s + w.reserved, 0))
    for (const w of p.warehouseStocks) {
      expect(w.onHand).toBeGreaterThanOrEqual(0)
      expect(w.reserved).toBeGreaterThanOrEqual(0)
      expect(w.reserved).toBeLessThanOrEqual(w.onHand)
    }
  }

  const settle = (ps: Promise<unknown>[]) => Promise.allSettled(ps)
  const ok = (r: PromiseSettledResult<unknown>[]) => r.filter((x) => x.status === 'fulfilled').length

  it('1. Migración: el stock de un producto anterior a multibodega queda completo en la bodega principal', async () => {
    const p = await legacyProduct(7)
    await sell(p.id, 2, main)
    expect(await stockOf(p.id, main)).toMatchObject({ onHand: 7, reserved: 2 })
    await expectConsistent(p.id)
  })

  it('2. La reserva se valida por bodega: hay 5 en total pero 0 en la bodega sur', async () => {
    const p = await product({ [norte]: 5 })
    await expect(sell(p.id, 1, sur)).rejects.toThrow(/Bodega sur/)
    await expect(sell(p.id, 1, sur)).rejects.toBeInstanceOf(FlowError)
    expect(await db.order.count({ where: { items: { some: { productId: p.id } } } })).toBe(0)
    await sell(p.id, 5, norte)
    await expectConsistent(p.id)
  })

  it('3. Doce ventas simultáneas en la bodega norte con 5 allí: se venden 5; la principal no se toca', async () => {
    const p = await product({ [norte]: 5, [main]: 20 })
    const r = await settle(Array.from({ length: 12 }, () => sell(p.id, 1, norte)))
    expect(ok(r)).toBe(5)
    expect(await stockOf(p.id, norte)).toMatchObject({ onHand: 5, reserved: 5 })
    expect(await stockOf(p.id, main)).toMatchObject({ onHand: 20, reserved: 0 })
    await expectConsistent(p.id)
  })

  it('4. Traslado y ventas a la vez sobre las mismas unidades: nunca se vende ni traslada de más', async () => {
    for (let i = 0; i < 4; i++) {
      const p = await product({ [norte]: 5 })
      const r = await settle([
        db.$transaction((tx) => transferStock(tx, { number: `TR-T4-${n}-${i}`, fromWarehouseId: norte, toWarehouseId: sur, items: [{ productId: p.id, quantity: 5 }] }, actor)),
        ...Array.from({ length: 5 }, () => sell(p.id, 1, norte)),
      ])
      const transferred = r[0].status === 'fulfilled'
      const sold = ok(r.slice(1))
      expect(transferred ? sold === 0 : sold === 5).toBe(true)
      await expectConsistent(p.id)
      expect((await db.product.findUniqueOrThrow({ where: { id: p.id } })).stockOnHand).toBe(5)
    }
  })

  it('5. Traslados cruzados simultáneos (norte→sur y sur→norte) terminan sin interbloqueo y el total no cambia', async () => {
    const p = await product({ [norte]: 20, [sur]: 20 })
    const r = await settle(Array.from({ length: 10 }, (_, i) =>
      db.$transaction((tx) => transferStock(tx, { number: `TR-T5-${n}-${i}`, fromWarehouseId: i % 2 ? norte : sur, toWarehouseId: i % 2 ? sur : norte, items: [{ productId: p.id, quantity: 2 }] }, actor)),
    ))
    expect(ok(r)).toBe(10)
    expect(await stockOf(p.id, norte)).toMatchObject({ onHand: 20 })
    expect(await stockOf(p.id, sur)).toMatchObject({ onHand: 20 })
    expect(await db.inventoryMovement.count({ where: { productId: p.id, type: { in: ['TRASLADO_SALIDA', 'TRASLADO_ENTRADA'] } } })).toBe(20)
    await expectConsistent(p.id)
  })

  it('6. El traslado no toma unidades reservadas por pedidos', async () => {
    const p = await product({ [norte]: 5 })
    await sell(p.id, 4, norte)
    await expect(db.$transaction((tx) => transferStock(tx, { number: `TR-T6-${n}`, fromWarehouseId: norte, toWarehouseId: sur, items: [{ productId: p.id, quantity: 2 }] }, actor))).rejects.toThrow(/1 disponible/)
    expect(await db.stockTransfer.count({ where: { number: `TR-T6-${n}` } })).toBe(0)
    await expectConsistent(p.id)
  })

  it('7. Despachar desde otra bodega libera la reserva de la original y descuenta en la elegida', async () => {
    const p = await product({ [norte]: 3, [sur]: 4 })
    const o = await sell(p.id, 3, norte)
    const r = await db.$transaction((tx) => dispatchOrder(tx, o.id, actor, sur))
    expect(r.warehouse).toBe('Bodega sur')
    expect(await stockOf(p.id, norte)).toMatchObject({ onHand: 3, reserved: 0 })
    expect(await stockOf(p.id, sur)).toMatchObject({ onHand: 1, reserved: 0 })
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).warehouseId).toBe(sur)
    await expectConsistent(p.id)
  })

  it('8. Despachar desde otra bodega sin disponible suficiente falla y deja todo como estaba', async () => {
    const p = await product({ [norte]: 3, [sur]: 2 })
    const o = await sell(p.id, 3, norte)
    await sell(p.id, 1, sur)
    await expect(db.$transaction((tx) => dispatchOrder(tx, o.id, actor, sur))).rejects.toBeInstanceOf(FlowError)
    expect((await db.order.findUniqueOrThrow({ where: { id: o.id } })).status).toBe('CONFIRMADO')
    expect(await stockOf(p.id, norte)).toMatchObject({ onHand: 3, reserved: 3 })
    await expectConsistent(p.id)
  })

  it('9. Cancelar libera la reserva en la bodega donde se hizo', async () => {
    const p = await product({ [sur]: 6 })
    const o = await sell(p.id, 4, sur)
    await db.$transaction((tx) => cancelOrder(tx, o.id, 'Cliente desistió', actor))
    expect(await stockOf(p.id, sur)).toMatchObject({ onHand: 6, reserved: 0 })
    await expectConsistent(p.id)
  })

  it('10. Costo promedio: 10 u. a $60.000 + recepción de 10 u. a $80.000 en otra bodega = $70.000, y la venta sale a ese costo', async () => {
    const p = await product({ [main]: 10 }, 60_000)
    const po = await db.purchaseOrder.create({ data: { number: `OC-MB-${n}`, supplierId, status: 'ENVIADA', items: { create: [{ productId: p.id, quantity: 10, unitCost: 80_000 }] } } })
    const r = await db.$transaction((tx) => receivePurchaseOrder(tx, po.id, actor, norte))
    expect(r.warehouse).toBe('Bodega norte')
    expect(Number((await db.product.findUniqueOrThrow({ where: { id: p.id } })).cost)).toBe(70_000)
    const mov = await db.inventoryMovement.findFirstOrThrow({ where: { purchaseOrderId: po.id } })
    expect([Number(mov.unitCost), Number(mov.avgCostAfter), mov.warehouseId, mov.warehouseOnHandAfter]).toEqual([80_000, 70_000, norte, 10])
    // El traslado no cambia el costo; el despacho deja la línea al promedio vigente.
    await db.$transaction((tx) => transferStock(tx, { number: `TR-T10-${n}`, fromWarehouseId: norte, toWarehouseId: sur, items: [{ productId: p.id, quantity: 5 }] }, actor))
    const o = await sell(p.id, 2, sur)
    await db.$transaction((tx) => dispatchOrder(tx, o.id, actor))
    expect(Number((await db.orderItem.findFirstOrThrow({ where: { orderId: o.id } })).unitCost)).toBe(70_000)
    expect(Number((await db.product.findUniqueOrThrow({ where: { id: p.id } })).cost)).toBe(70_000)
    await expectConsistent(p.id)
  })

  it('11. Tres recepciones simultáneas del mismo producto en bodegas distintas: el promedio final es exacto', async () => {
    const p = await product({ [main]: 10 }, 60_000)
    const pos = await Promise.all([[norte, 80_000], [sur, 100_000], [main, 60_000]].map(([, c], i) =>
      db.purchaseOrder.create({ data: { number: `OC-T11-${n}-${i}`, supplierId, status: 'ENVIADA', items: { create: [{ productId: p.id, quantity: 10, unitCost: c as number }] } } })))
    const targets = [norte, sur, main]
    const r = await settle(pos.map((po, i) => db.$transaction((tx) => receivePurchaseOrder(tx, po.id, actor, targets[i]))))
    expect(ok(r)).toBe(3)
    const after = await db.product.findUniqueOrThrow({ where: { id: p.id } })
    // (10×60.000 + 10×80.000 + 10×100.000 + 10×60.000) / 40 = 75.000
    expect(after.stockOnHand).toBe(40)
    expect(Number(after.cost)).toBe(75_000)
    await expectConsistent(p.id)
  })

  it('12. Ajuste de conteo en una bodega: solo cambia esa bodega, sale al promedio y Contabilidad registra el faltante', async () => {
    await ensureSetup(db)
    const p = await product({ [norte]: 8, [sur]: 3 }, 70_000)
    const r = await db.$transaction((tx) => adjustStock(tx, { productId: p.id, warehouseId: norte, delta: -2, type: 'AJUSTE_NEGATIVO', reason: 'Conteo', documentRef: 'CONTEO-X' }, actor))
    expect(r.warehouseOnHand).toBe(6)
    expect(await stockOf(p.id, sur)).toMatchObject({ onHand: 3 })
    await expect(db.$transaction((tx) => adjustStock(tx, { productId: p.id, warehouseId: sur, delta: -4, type: 'AJUSTE_NEGATIVO', reason: 'Conteo' }, actor))).rejects.toThrow(/Bodega sur/)
    const cfg = { fechaInicio: '2026-01-01', uvt: 52374, diasCreditoProveedor: 30, cuentas: { ...CUENTAS_DEFAULT } }
    const e = await db.$transaction((tx) => postInventoryAdjustment(tx, r.movementId, cfg))
    expect(e?.created).toBe(true)
    const again = await db.$transaction((tx) => postInventoryAdjustment(tx, r.movementId, cfg))
    expect(again?.created).toBe(false)
    const entry = await db.journalEntry.findFirstOrThrow({ where: { sourceKey: `AJUSTE_INVENTARIO:${r.movementId}` }, include: { lines: { include: { account: true } } } })
    expect(entry.type).toBe('AI')
    expect(Number(entry.totalDebit)).toBe(140_000)
    expect(entry.lines.map((l) => [l.account.code, Number(l.debit), Number(l.credit)]).sort()).toEqual([['1435', 0, 140_000], ['5195', 140_000, 0]])
    await expectConsistent(p.id)
  })

  it('13. Una entrada manual con costo recalcula el promedio; sin costo entra al promedio vigente', async () => {
    const p = await product({ [main]: 10 }, 50_000)
    await db.$transaction((tx) => adjustStock(tx, { productId: p.id, warehouseId: sur, delta: 10, type: 'ENTRADA', reason: 'Compra de contado', unitCost: 70_000 }, actor))
    expect(Number((await db.product.findUniqueOrThrow({ where: { id: p.id } })).cost)).toBe(60_000)
    await db.$transaction((tx) => adjustStock(tx, { productId: p.id, warehouseId: sur, delta: 5, type: 'DEVOLUCION', reason: 'Devolución' }, actor))
    expect(Number((await db.product.findUniqueOrThrow({ where: { id: p.id } })).cost)).toBe(60_000)
    await expectConsistent(p.id)
  })

  it('14. Una bodega inactiva no recibe pedidos ni traslados', async () => {
    const off = (await db.warehouse.create({ data: { code: `OFF-${n}`, name: 'Bodega cerrada', active: false } })).id
    const p = await product({ [norte]: 5 })
    await expect(sell(p.id, 1, off)).rejects.toThrow(/inactiva/)
    await expect(db.$transaction((tx) => transferStock(tx, { number: `TR-T14-${n}`, fromWarehouseId: norte, toWarehouseId: off, items: [{ productId: p.id, quantity: 1 }] }, actor))).rejects.toThrow(/inactiva/)
    await expectConsistent(p.id)
  })
})
