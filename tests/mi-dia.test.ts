// «Mi día», avisos por permiso y alcance del tablero: cada rol ve lo que puede resolver y nada más.
import { execSync } from 'node:child_process'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '@prisma/client'
import type { CurrentUser } from '../lib/authz'
import { rolesToNotify } from '../lib/avisos-internos'
import { dashboardScope } from '../lib/dashboard-data'
import { sortTasks, type MyDayTask } from '../lib/mi-dia'
import { ROLE_CODES, permissionsFor, type RoleCode } from '../lib/rbac'

const sesion = vi.hoisted(() => {
  // El cliente de Prisma se crea al importar las librerías: la base de esta prueba se fija antes.
  if (process.env.TEST_DATABASE_URL) {
    const url = new URL(process.env.TEST_DATABASE_URL)
    url.pathname = `/${url.pathname.slice(1) || 'cs360'}_midia`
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

describe('Reglas por rol', () => {
  it('Bodega y Logística no reciben cifras comerciales en el tablero', () => {
    const see = Object.fromEntries(ROLE_CODES.map((r) => [r, dashboardScope({ permissions: permissionsFor(r) })]))
    expect(see.BODEGA).toMatchObject({ commercial: false, inventory: true })
    expect(see.LOGISTICA).toMatchObject({ commercial: false, inventory: false })
    expect(see.MARKETING).toMatchObject({ commercial: true, inventory: false })
    for (const r of ['ADMIN', 'GERENCIA', 'COORDINACION', 'ASESOR']) expect(see[r], r).toMatchObject({ commercial: true, inventory: true })
  })

  it('avisa a quien opera; al Administrador solo si nadie más puede', () => {
    expect(rolesToNotify('orders.prepare')).toEqual(['BODEGA'])
    expect(rolesToNotify('logistics.manage')).toEqual(['LOGISTICA'])
    expect(rolesToNotify('comms.manage')).toEqual(['COORDINACION', 'ASESOR'])
    expect(rolesToNotify('orders.prepare', { overrides: { BODEGA: ['dashboard.view'] } })).toEqual(['ADMIN'])
  })

  it('ordena por urgencia y deja al final lo que está al día', () => {
    const t = (key: string, tone: MyDayTask['tone'], count: number): MyDayTask => ({ key, tone, count, title: key, hint: '', href: '', items: [] })
    expect(sortTasks([t('a', 'red', 0), t('b', 'electric', 2), t('c', 'orange', 1), t('d', 'red', 1)]).map((x) => x.key)).toEqual(['d', 'c', 'b', 'a'])
  })
})

describe.skipIf(!baseUrl)('Con base de datos', () => {
  let db: PrismaClient
  const p = (id: string) => ({ params: Promise.resolve({ id }) })
  const patch = (body: unknown) => new Request('http://localhost/x', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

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
    for (const code of ROLE_CODES) {
      await db.role.create({ data: { code, name: code } })
      await db.user.create({ data: { id: `u-${code}`, email: `${code}@cs360.test`, name: code, roleCode: code } })
    }
    for (const code of ['A01', 'A02']) await db.employee.create({ data: { code, label: code } })
    await db.user.update({ where: { id: 'u-ASESOR' }, data: { employeeCode: 'A01' } })
    const categoryId = (await db.productCategory.create({ data: { name: 'Frenos' } })).id
    const loc = await db.inventoryLocation.create({ data: { code: 'EST-04', name: 'Estante 4' } })
    const prod = await db.product.create({ data: { sku: 'FR-001', name: 'Pastilla', categoryId, price: 100_000, taxRate: 19, stockOnHand: 10, locationId: loc.id } })
    const items = { create: { productId: prod.id, description: 'Pastilla', quantity: 2, unitPrice: 100_000, lineTotal: 200_000 } }
    const base = { date: new Date(), total: 238_000, items }
    // q1: cotización del asesor A01 que Coordinación convirtió en pedido (el pedido no lo creó el asesor).
    await db.quotation.create({ data: { id: 'q1', number: 'COT-1', date: new Date(), channel: 'WhatsApp', advisorCode: 'A01', status: 'CONVERTIDA' } })
    await db.quotation.create({ data: { id: 'q2', number: 'COT-2', date: new Date(), channel: 'WhatsApp', advisorCode: 'A02', status: 'ENVIADA', validUntil: new Date(Date.now() - 86_400_000) } })
    await db.quotation.create({ data: { id: 'q3', number: 'COT-3', date: new Date(), channel: 'WhatsApp', advisorCode: 'A01', status: 'ENVIADA', validUntil: new Date(Date.now() - 86_400_000) } })
    await db.order.create({ data: { ...base, id: 'o1', number: 'PED-1', status: 'CONFIRMADO', quotationId: 'q1', createdById: 'u-COORDINACION' } })
    await db.order.create({ data: { ...base, id: 'o2', number: 'PED-2', status: 'DESPACHADO', createdById: 'u-COORDINACION' } })
    await db.order.create({ data: { ...base, id: 'o3', number: 'PED-3', status: 'DESPACHADO', isDirectSale: true, createdById: 'u-COORDINACION' } })
    await db.order.create({ data: { ...base, id: 'o4', number: 'PED-4', status: 'DESPACHADO', createdById: 'u-COORDINACION', deliveries: { create: { status: 'FALLIDA', scheduledFor: new Date(), incident: 'No había nadie' } } } })
    await db.order.create({ data: { ...base, id: 'o5', number: 'V001', status: 'HISTORICO', isHistorical: true } })
  }, 120_000)

  beforeEach(async () => { await db.notification.deleteMany() })
  afterAll(async () => {
    await db?.$disconnect()
    const { disconnectAll } = await import('../lib/plataforma/tenancy')
    await disconnectAll()
  })

  const counts = async (u: CurrentUser) => {
    const { buildMyDay } = await import('../lib/mi-dia')
    return Object.fromEntries((await buildMyDay(u)).map((t) => [t.key, t.count]))
  }

  it('cada rol recibe sus tareas con el conteo correcto', async () => {
    expect(await counts(user('BODEGA'))).toEqual({ dispatch: 1, count: 0, purchases: 0, reorder: 0 })
    expect(await counts(user('LOGISTICA'))).toEqual({ to_schedule: 1, deliveries_late: 0, deliveries_today: 0, deliveries_failed: 1 })
    expect(await counts(user('ASESOR', { employeeCode: 'A01' }))).toMatchObject({ quotes_expired: 1, payments: 1 })
    expect(await counts(user('COORDINACION'))).toMatchObject({ quotes_expired: 2, payments: 4 })
  })

  it('el tablero de Bodega y Logística no trae ventas', async () => {
    const { dashboardPayload } = await import('../lib/dashboard-data')
    const b = (await dashboardPayload(user('BODEGA'))).data
    expect(b.kpis.map((k) => k.metric)).toEqual(['inventario'])
    for (const k of ['weekly', 'funnel', 'loss', 'channels', 'advisors', 'response']) expect(b[k], k).toEqual([])
    expect((await dashboardPayload(user('LOGISTICA'))).data).toEqual({})
    expect((await dashboardPayload(user('GERENCIA'))).data.kpis).toHaveLength(4)
  })

  it('detalle del pedido: ubicación para Bodega sin valores, y alcance del asesor', async () => {
    const { GET } = await import('../app/api/pedidos/[id]/route')
    sesion.user = user('BODEGA')
    const bodega = await (await GET(new Request('http://localhost/x'), p('o1'))).json()
    expect(bodega.lines[0].cells).toEqual(['FR-001', 'Pastilla', 'EST-04', '2'])
    expect(JSON.stringify(bodega)).not.toContain('$')
    sesion.user = user('ASESOR', { employeeCode: 'A01' })
    expect((await GET(new Request('http://localhost/x'), p('o1'))).status).toBe(200)
    expect((await GET(new Request('http://localhost/x'), p('o2'))).status).toBe(404)
    sesion.user = user('MARKETING')
    expect((await GET(new Request('http://localhost/x'), p('o1'))).status).toBe(403)
  })

  it('detalle de la cotización: el asesor no abre las de otro', async () => {
    const { GET } = await import('../app/api/cotizaciones/[id]/route')
    sesion.user = user('ASESOR', { employeeCode: 'A01' })
    expect((await GET(new Request('http://localhost/x'), p('q3'))).status).toBe(200)
    expect((await GET(new Request('http://localhost/x'), p('q2'))).status).toBe(404)
  })

  it('Bodega solo pasa de confirmado a preparación', async () => {
    const { PATCH } = await import('../app/api/pedidos/[id]/route')
    sesion.user = user('ASESOR', { employeeCode: 'A01' })
    expect((await PATCH(patch({ status: 'PREPARACION' }), p('o1'))).status).toBe(403)
    sesion.user = user('BODEGA')
    expect((await PATCH(patch({ status: 'PENDIENTE' }), p('o1'))).status).toBe(403)
    expect((await PATCH(patch({ status: 'ENTREGADO' }), p('o2'))).status).toBe(403)
    expect((await PATCH(patch({ status: 'PREPARACION' }), p('o1'))).status).toBe(200)
    expect((await PATCH(patch({ status: 'CONFIRMADO' }), p('o1'))).status).toBe(403)
  })

  it('los avisos quedan a nombre de cada persona, no de un rol', async () => {
    const { notifyNewOrder, notifyOrderOwners } = await import('../lib/avisos-internos')
    expect(await notifyNewOrder({ number: 'PED-1', units: 2 }, 'u-COORDINACION')).toBe(1)
    expect(await db.notification.findMany({ select: { userId: true } })).toEqual([{ userId: 'u-BODEGA' }])
    await db.notification.deleteMany()
    // Asesor de la cotización y quien creó el pedido; quien hizo la acción no se avisa a sí mismo.
    const aviso = { type: 'X', title: 't', message: 'm', link: '/admin/pedidos' }
    expect(await notifyOrderOwners('o1', aviso)).toBe(2)
    expect(await notifyOrderOwners('o1', aviso, 'u-COORDINACION')).toBe(1)
  })
})
