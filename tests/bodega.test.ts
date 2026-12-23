// Bodega y Logística: recepción parcial, devoluciones y cierre de entregas.
import { execSync } from 'node:child_process'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '@prisma/client'
import type { CurrentUser } from '../lib/authz'
import { permissionsFor, type RoleCode } from '../lib/rbac'

const sesion = vi.hoisted(() => {
  // El cliente de Prisma se crea al importar las librerías: la base de esta prueba se fija antes.
  if (process.env.TEST_DATABASE_URL) {
    const url = new URL(process.env.TEST_DATABASE_URL)
    url.pathname = `/${url.pathname.slice(1) || 'cs360'}_bodega`
    process.env.DATABASE_URL = url.toString()
  }
  return { user: null as unknown }
})
vi.mock('@/auth', () => ({ auth: async () => null }))
vi.mock('next/server', async (original) => ({ ...(await original<typeof import('next/server')>()), after: () => undefined }))
vi.mock('@/lib/authz', async (original) => {
  const real = await original<typeof import('../lib/authz')>()
  const { NextResponse } = await import('next/server')
  return {
    ...real,
    apiGuard: async (p?: string) => {
      const u = sesion.user as CurrentUser | null
      return u && (!p || (u.permissions as string[]).includes(p)) ? { ok: true, user: u } : { ok: false, response: NextResponse.json({}, { status: 403 }) }
    },
  }
})

const baseUrl = process.env.TEST_DATABASE_URL
const user = (role: RoleCode, x: Partial<CurrentUser> = {}): CurrentUser => ({
  id: `u-${role}`, name: role, email: `${role}@cs360.test`, role, employeeCode: null, customerId: null, companyId: 'principal', companyName: 'CS',
  permissions: permissionsFor(role), modules: [], isPlatformAdmin: false, ...x,
})
const bodega = user('BODEGA')
const logistica = user('LOGISTICA')

describe.skipIf(!baseUrl)('Bodega y Logística (PostgreSQL real)', () => {
  let db: PrismaClient
  type Handler = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>
  const call = async (as: CurrentUser, handler: unknown, id: string, body?: unknown) => {
    sesion.user = as
    const init = body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    const r = await (handler as Handler)(new Request('http://localhost/x', init), { params: Promise.resolve({ id }) })
    return { status: r.status, body: (await r.json()) as { message?: string; error?: string } }
  }

  beforeAll(async () => {
    if (/supabase|pooler/i.test(baseUrl!)) throw new Error('TEST_DATABASE_URL debe ser una base local desechable, no Supabase.')
    const url = new URL(process.env.DATABASE_URL!)
    const dbName = url.pathname.slice(1)
    const admin = new PrismaClient({ datasourceUrl: baseUrl })
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`)
    await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`)
    await admin.$disconnect()
    execSync('npx prisma db push --skip-generate', { env: { ...process.env, DATABASE_URL: url.toString(), DIRECT_URL: url.toString() }, stdio: 'pipe' })
    db = new PrismaClient({ datasourceUrl: url.toString() })
    for (const code of ['BODEGA', 'LOGISTICA', 'COORDINACION'] as const) {
      await db.role.create({ data: { code, name: code } })
      await db.user.create({ data: { id: `u-${code}`, email: `${code}@cs360.test`, name: code, roleCode: code } })
    }
    const categoryId = (await db.productCategory.create({ data: { name: 'Frenos' } })).id
    for (const n of [1, 2]) await db.product.create({ data: { id: `p${n}`, sku: `FR-00${n}`, name: `Pastilla ${n}`, categoryId, price: 100_000, cost: 60_000, taxRate: 19 } })
    await db.supplier.create({ data: { id: 's1', name: 'Proveedor Uno' } })
  }, 120_000)

  beforeEach(async () => {
    for (const t of ['Notification', 'Delivery', 'InventoryMovement', 'WarehouseStock', 'OrderStatusHistory', 'OrderItem', 'Order', 'PurchaseOrderItem', 'PurchaseOrder']) await db.$executeRawUnsafe(`DELETE FROM "${t}"`)
    await db.product.updateMany({ data: { stockOnHand: 10, stockReserved: 0, cost: 60_000 } })
    await db.purchaseOrder.create({ data: { id: 'oc1', number: 'OC-1', supplierId: 's1', status: 'ENVIADA', total: 1_300_000, items: { create: [{ id: 'l1', productId: 'p1', quantity: 10, unitCost: 80_000 }, { id: 'l2', productId: 'p2', quantity: 5, unitCost: 100_000 }] } } })
    await db.order.create({
      data: {
        id: 'o1', number: 'PED-1', date: new Date(), status: 'DESPACHADO', total: 500_000, createdById: 'u-COORDINACION',
        items: { create: [{ id: 'i1', productId: 'p1', description: 'Pastilla 1', quantity: 3, unitPrice: 100_000, lineTotal: 300_000, unitCost: 60_000 }, { id: 'i2', productId: 'p2', description: 'Pastilla 2', quantity: 2, unitPrice: 100_000, lineTotal: 200_000, unitCost: 60_000 }] },
        deliveries: { create: { id: 'e1', scheduledFor: new Date(), address: 'Calle 1' } },
      },
    })
  })
  afterAll(async () => {
    await db?.$disconnect()
    const { disconnectAll } = await import('../lib/plataforma/tenancy')
    await disconnectAll()
  })

  const stock = async (id: string) => (await db.product.findUniqueOrThrow({ where: { id } })).stockOnHand
  const line = (id: string, quantity: number, seen = 0) => ({ id, quantity, seen })

  it('recepción parcial: ingresa lo que llegó, la orden sigue abierta y el doble envío no suma dos veces', async () => {
    const { POST } = await import('../app/api/compras/ordenes/[id]/recibir/route')
    const { POST: cancelar } = await import('../app/api/compras/ordenes/[id]/cancelar/route')
    expect((await call(logistica, POST, 'oc1', { lines: [line('l1', 4)] })).status).toBe(403)
    expect((await call(bodega, POST, 'oc1', { lines: [line('l1', 11)] })).status).toBe(409)
    expect((await call(bodega, POST, 'oc1', { lines: [line('l1', 0)] })).status).toBe(400)
    expect((await call(bodega, POST, 'oc1', { lines: [line('i1', 1)] })).status).toBe(400)
    const two = await Promise.all([1, 2].map(() => call(bodega, POST, 'oc1', { lines: [line('l1', 4), line('l2', 0)] })))
    expect(two.map((r) => r.status).sort()).toEqual([200, 409])
    expect([await stock('p1'), await stock('p2')]).toEqual([14, 10])
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: 'oc1' } })).status).toBe('ENVIADA')
    // Promedio: (10 × 60.000 + 4 × 80.000) / 14
    expect(Number((await db.product.findUniqueOrThrow({ where: { id: 'p1' } })).cost)).toBeCloseTo(65_714.29, 1)
    expect((await call(user('ADMIN'), cancelar, 'oc1', { reason: 'No llega' })).status).toBe(409)

    expect((await call(bodega, POST, 'oc1', { lines: [line('l1', 6, 4), line('l2', 5)] })).status).toBe(200)
    expect([await stock('p1'), await stock('p2')]).toEqual([20, 15])
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: 'oc1' } })).status).toBe('RECIBIDA')
  })

  it('cerrar con faltantes exige haber recibido algo; sin líneas se recibe todo', async () => {
    const { POST } = await import('../app/api/compras/ordenes/[id]/recibir/route')
    expect((await call(bodega, POST, 'oc1', { lines: [line('l1', 0)], faltante: 'CERRAR' })).status).toBe(409)
    expect((await call(bodega, POST, 'oc1', { lines: [line('l1', 4)], faltante: 'CERRAR' })).body.message).toMatch(/11 unidad\(es\) sin recibir/)
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: 'oc1' } })).status).toBe('RECIBIDA')
    await db.purchaseOrder.create({ data: { id: 'oc2', number: 'OC-2', supplierId: 's1', status: 'ENVIADA', items: { create: { productId: 'p2', quantity: 5, unitCost: 60_000 } } } })
    expect((await call(bodega, POST, 'oc2', {})).status).toBe(200)
    expect(await stock('p2')).toBe(15)
  })

  it('devolución: lo bueno vuelve al stock, lo averiado no, y al regresar todo el pedido queda devuelto', async () => {
    const { POST } = await import('../app/api/pedidos/[id]/devolucion/route')
    const d = { motivo: 'Referencia equivocada', estado: 'BUENO' }
    expect((await call(logistica, POST, 'o1', { ...d, lines: [line('i1', 1)] })).status).toBe(403)
    expect((await call(bodega, POST, 'o1', { ...d, lines: [line('i1', 4)] })).status).toBe(409)
    const two = await Promise.all([1, 2].map(() => call(bodega, POST, 'o1', { ...d, lines: [line('i1', 3)] })))
    expect(two.map((r) => r.status).sort()).toEqual([200, 409])
    expect(await stock('p1')).toBe(13)
    expect((await db.order.findUniqueOrThrow({ where: { id: 'o1' } })).status).toBe('DESPACHADO')
    expect(await db.notification.count({ where: { userId: 'u-COORDINACION', type: 'PEDIDO_DEVUELTO' } })).toBe(1)

    expect((await call(bodega, POST, 'o1', { ...d, estado: 'AVERIADO', lines: [line('i2', 2)] })).status).toBe(200)
    expect(await stock('p2')).toBe(10)
    expect((await db.order.findUniqueOrThrow({ where: { id: 'o1' } })).status).toBe('DEVUELTO')
    expect((await db.delivery.findUniqueOrThrow({ where: { id: 'e1' } })).status).toBe('FALLIDA')
    expect((await call(bodega, POST, 'o1', { ...d, lines: [line('i2', 1, 2)] })).status).toBe(409)
  })

  it('no se devuelve un pedido que no ha salido', async () => {
    const { POST } = await import('../app/api/pedidos/[id]/devolucion/route')
    await db.order.update({ where: { id: 'o1' }, data: { status: 'CONFIRMADO' } })
    expect((await call(bodega, POST, 'o1', { motivo: 'Prueba', estado: 'BUENO', lines: [line('i1', 1)] })).status).toBe(409)
  })

  it('entrega: exige quién recibe, el pedido despachado, y se cierra una sola vez', async () => {
    const { PATCH } = await import('../app/api/logistica/entregas/[id]/route')
    expect((await call(bodega, PATCH, 'e1', { status: 'ENTREGADA', receivedBy: 'Portería' })).status).toBe(403)
    expect((await call(logistica, PATCH, 'e1', { status: 'ENTREGADA' })).status).toBe(400)
    await db.order.update({ where: { id: 'o1' }, data: { status: 'PREPARACION' } })
    expect((await call(logistica, PATCH, 'e1', { status: 'ENTREGADA', receivedBy: 'Portería' })).status).toBe(409)
    await db.order.update({ where: { id: 'o1' }, data: { status: 'DESPACHADO' } })
    expect((await call(logistica, PATCH, 'e1', { status: 'ENTREGADA', receivedBy: 'Portería' })).status).toBe(200)
    expect(await db.delivery.findUniqueOrThrow({ where: { id: 'e1' } })).toMatchObject({ status: 'ENTREGADA', receivedBy: 'Portería' })
    expect((await db.order.findUniqueOrThrow({ where: { id: 'o1' } })).status).toBe('ENTREGADO')
    expect((await call(logistica, PATCH, 'e1', { status: 'FALLIDA', incident: 'Error' })).status).toBe(409)
  })
})
