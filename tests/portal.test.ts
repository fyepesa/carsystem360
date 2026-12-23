// Portal del cliente: qué ve, qué puede responder y que nunca alcanza datos de otro cliente ni información interna.
import { execSync } from 'node:child_process'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '@prisma/client'
import type { CurrentUser } from '../lib/authz'
import { LOSS_REASONS } from '../lib/catalogs'
import { ORDER_STEPS, REJECT_REASONS, quoteState, stepsDone } from '../lib/portal'
import { permissionsFor, type RoleCode } from '../lib/rbac'

const sesion = vi.hoisted(() => {
  // El cliente de Prisma se crea al importar las librerías: la base de esta prueba se fija antes.
  if (process.env.TEST_DATABASE_URL) {
    const url = new URL(process.env.TEST_DATABASE_URL)
    url.pathname = `/${url.pathname.slice(1) || 'cs360'}_portal`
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
const uno = user('CLIENTE', { id: 'u-uno', customerId: 'c1' })
const dos = user('CLIENTE', { id: 'u-dos', customerId: 'c2' })
const DAY = 86_400_000

describe('Reglas del portal', () => {
  it('solo se responde una cotización con precio, vigente y no histórica', () => {
    const q = { status: 'ENVIADA', validUntil: null as Date | null, isHistorical: false }
    expect(quoteState(q)).toBe('RESPONDER')
    expect(quoteState({ ...q, validUntil: new Date(Date.now() - 1000) })).toBe('VENCIDA')
    expect(quoteState({ ...q, isHistorical: true })).toBeNull()
    for (const status of ['NUEVA', 'EN_REVISION', 'PENDIENTE_INFO', 'ACEPTADA', 'RECHAZADA', 'CONVERTIDA']) expect(quoteState({ ...q, status })).toBeNull()
  })
  it('una entrega parcial no aparece como entregada', () => {
    expect([stepsDone('PENDIENTE'), stepsDone('CONFIRMADO'), stepsDone('PARCIAL'), stepsDone('ENTREGADO')]).toEqual([0, 1, 3, ORDER_STEPS.length])
  })
  it('los motivos del cliente existen en los motivos de pérdida', () => {
    for (const r of REJECT_REASONS) expect(LOSS_REASONS).toContain(r.value)
  })
})

describe.skipIf(!baseUrl)('Con base de datos', () => {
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
    await db.employee.create({ data: { code: 'A01', label: 'Colaborador A01' } })
    for (const code of ['ASESOR', 'COORDINACION', 'CLIENTE'] as const) await db.role.create({ data: { code, name: code } })
    await db.user.create({ data: { id: 'u-ASESOR', email: 'asesor@cs360.test', name: 'Asesor Interno', roleCode: 'ASESOR', employeeCode: 'A01' } })
    await db.user.create({ data: { id: 'u-COORDINACION', email: 'coord@cs360.test', name: 'Coordinación', roleCode: 'COORDINACION' } })
    const categoryId = (await db.productCategory.create({ data: { name: 'Frenos' } })).id
    await db.product.create({ data: { id: 'p1', sku: 'FR-001', name: 'Pastilla', categoryId, price: 100_000, cost: 61_234, taxRate: 19, stockOnHand: 10 } })
    for (const [id, n] of [['c1', '1'], ['c2', '2']]) {
      await db.customer.create({ data: { id, code: `C00${n}`, name: `Taller ${n}`, type: 'TALLER', phone: `300111000${n}`, city: 'Medellín' } })
      await db.user.create({ data: { id: n === '1' ? 'u-uno' : 'u-dos', email: `cliente${n}@cs360.test`, name: `Taller ${n}`, roleCode: 'CLIENTE', customerId: id } })
    }
  }, 120_000)

  beforeEach(async () => {
    for (const t of [db.notification, db.followUpTask, db.quotationStatusHistory, db.interaction, db.customerVehicle, db.delivery, db.payment, db.order, db.quotation]) await (t as unknown as { deleteMany: () => Promise<unknown> }).deleteMany()
    await db.auditLog.deleteMany()
    await db.customer.update({ where: { id: 'c1' }, data: { phone: '3001110001', city: 'Medellín' } })
    await db.quotation.create({
      data: {
        id: 'q1', number: 'COT-1', date: new Date(), channel: 'WhatsApp', advisorCode: 'A01', customerId: 'c1', status: 'ENVIADA', subtotal: 200_000, tax: 38_000, total: 238_000,
        validUntil: new Date(Date.now() + 5 * DAY), notes: 'NOTA INTERNA',
        items: { create: { productId: 'p1', description: 'Pastilla', quantity: 2, unitPrice: 100_000, lineTotal: 200_000 } },
      },
    })
    await db.order.create({
      data: {
        id: 'o1', number: 'PED-1', date: new Date(), channel: 'WhatsApp', customerId: 'c1', status: 'DESPACHADO', subtotal: 200_000, tax: 38_000, total: 238_000, paidAmount: 100_000,
        items: { create: { productId: 'p1', description: 'Pastilla', quantity: 2, unitPrice: 100_000, lineTotal: 200_000, unitCost: 61_234 } },
        history: { create: { toStatus: 'DESPACHADO', note: 'NOTA INTERNA', userName: 'Asesor Interno' } },
        payments: { create: { amount: 100_000, method: 'Transferencia', paidAt: new Date() } },
        deliveries: { create: { scheduledFor: new Date(), status: 'FALLIDA', courier: 'Mensajero Interno', incident: 'INCIDENTE INTERNO', notes: 'NOTA INTERNA' } },
      },
    })
  })
  afterAll(async () => {
    await db?.$disconnect()
    const { disconnectAll } = await import('../lib/plataforma/tenancy')
    await disconnectAll()
  })

  it('el detalle es solo del dueño y no trae información interna', async () => {
    const pedido = (await import('../app/api/portal/pedidos/[id]/route')).GET
    const cotizacion = (await import('../app/api/portal/cotizaciones/[id]/route')).GET
    expect((await call(dos, pedido, 'o1')).status).toBe(404)
    expect((await call(dos, cotizacion, 'q1')).status).toBe(404)
    expect((await call(user('ASESOR'), pedido, 'o1')).status).toBe(403)
    expect((await call(user('CLIENTE'), pedido, 'o1')).status).toBe(403)
    const o = await call(uno, pedido, 'o1')
    const q = await call(uno, cotizacion, 'q1')
    expect([o.status, q.status]).toEqual([200, 200])
    const text = JSON.stringify([o.body, q.body])
    expect(text).toContain('FR-001')
    expect(text).toMatch(/138\.000/) // saldo
    expect(text).not.toMatch(/INTERN|Interno|61\.?234/)
  })

  it('aceptar: solo el dueño, al valor que vio, una sola vez y sin crear el pedido', async () => {
    const { PATCH } = await import('../app/api/portal/cotizaciones/[id]/route')
    await db.followUpTask.create({ data: { title: 'Descuento 10 % COT-1', dueDate: new Date(), quotationId: 'q1' } })
    const ok = { respuesta: 'ACEPTAR', total: '238000', nota: 'Entregar en la mañana' }
    expect((await call(dos, PATCH, 'q1', ok)).status).toBe(404)
    expect((await call(uno, PATCH, 'q1', { ...ok, total: '200000' })).status).toBe(409)
    expect((await db.quotation.findUniqueOrThrow({ where: { id: 'q1' } })).status).toBe('ENVIADA')
    const both = await Promise.all([call(uno, PATCH, 'q1', ok), call(uno, PATCH, 'q1', ok)])
    expect(both.map((r) => r.status).sort()).toEqual([200, 409])
    expect((await db.quotation.findUniqueOrThrow({ where: { id: 'q1' } })).status).toBe('ACEPTADA')
    expect(await db.quotationStatusHistory.count({ where: { quotationId: 'q1', toStatus: 'ACEPTADA' } })).toBe(1)
    expect(await db.order.count({ where: { quotationId: 'q1' } })).toBe(0)
    expect(await db.followUpTask.count({ where: { status: 'PENDIENTE' } })).toBe(0)
    expect(await db.notification.findMany({ select: { userId: true, type: true } })).toEqual([{ userId: 'u-ASESOR', type: 'COTIZACION_ACEPTADA' }])
  })

  it('rechazar exige motivo y lo deja en los indicadores; sin asesor avisa a quienes convierten', async () => {
    const { PATCH } = await import('../app/api/portal/cotizaciones/[id]/route')
    await db.quotation.update({ where: { id: 'q1' }, data: { advisorCode: null } })
    expect((await call(uno, PATCH, 'q1', { respuesta: 'RECHAZAR' })).status).toBe(400)
    expect((await call(uno, PATCH, 'q1', { respuesta: 'RECHAZAR', motivo: 'Precio' })).status).toBe(200)
    expect(await db.quotation.findUniqueOrThrow({ where: { id: 'q1' } })).toMatchObject({ status: 'RECHAZADA', lossReason: 'Precio' })
    expect((await db.notification.findMany()).map((n) => n.userId)).toContain('u-COORDINACION')
  })

  it('una cotización vencida o en preparación no se responde', async () => {
    const { PATCH } = await import('../app/api/portal/cotizaciones/[id]/route')
    const ok = { respuesta: 'ACEPTAR', total: '238000' }
    await db.quotation.update({ where: { id: 'q1' }, data: { validUntil: new Date(Date.now() - DAY) } })
    expect((await call(uno, PATCH, 'q1', ok)).body.error).toMatch(/venció/)
    await db.quotation.update({ where: { id: 'q1' }, data: { validUntil: null, status: 'EN_REVISION' } })
    expect((await call(uno, PATCH, 'q1', ok)).status).toBe(409)
  })

  it('repetir compra: lleva los productos propios al equipo y no los de otro cliente', async () => {
    const { POST } = await import('../app/api/portal/solicitudes/route')
    const d = { kind: 'REPETIR', origen: 'PEDIDO', id: 'o1', description: 'Esta vez 4' }
    expect((await call(dos, POST, '', d)).status).toBe(404)
    expect((await call(uno, POST, '', d)).status).toBeLessThan(300)
    const i = await db.interaction.findFirstOrThrow()
    expect(i).toMatchObject({ customerId: 'c1', status: 'ABIERTA', reason: 'Solicitud de cotización' })
    expect(i.notes).toBe('Repetir pedido PED-1: 2 × FR-001 Pastilla. Esta vez 4')
  })

  it('datos y vehículos: cambia lo suyo, no la identidad ni el teléfono de otro', async () => {
    const { PATCH } = await import('../app/api/portal/datos/route')
    const { POST } = await import('../app/api/portal/vehiculos/route')
    expect((await call(uno, PATCH, '', { phone: '3001110002' })).status).toBe(409)
    expect((await call(uno, PATCH, '', { city: 'Bello', name: 'Otro', email: 'otro@cs360.test', creditLimit: 9 })).status).toBe(200)
    expect(await db.customer.findUniqueOrThrow({ where: { id: 'c1' } })).toMatchObject({ city: 'Bello', name: 'Taller 1', email: null, creditLimit: null, phone: '3001110001' })
    expect((await call(uno, POST, '', { make: 'Mazda', model: '3', plate: 'abc-123' })).status).toBe(201)
    expect((await call(uno, POST, '', { make: 'Mazda', model: '3', plate: 'ABC123' })).status).toBe(409)
    expect(await db.customerVehicle.findMany({ select: { customerId: true, plate: true } })).toEqual([{ customerId: 'c1', plate: 'ABC123' }])
  })
})
