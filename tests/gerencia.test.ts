// Gerencia y Marketing: aprobaciones, metas por asesor, exportación, campañas y publicaciones.
import { execSync } from 'node:child_process'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '@prisma/client'
import type { CurrentUser } from '../lib/authz'
import { csvCell } from '../lib/csv'
import { addMonths, daysInMonth, isMonth, monthRange } from '../lib/meses'
import { goalStatus, monthProgress, parseGoals } from '../lib/metas'
import { permissionsFor, type RoleCode } from '../lib/rbac'

const sesion = vi.hoisted(() => {
  // El cliente de Prisma se crea al importar las librerías: la base de esta prueba se fija antes.
  if (process.env.TEST_DATABASE_URL) {
    const url = new URL(process.env.TEST_DATABASE_URL)
    url.pathname = `/${url.pathname.slice(1) || 'cs360'}_gerencia`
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
const gerencia = user('GERENCIA')
const marketing = user('MARKETING')

describe('Reglas puras', () => {
  it('meses en hora de Colombia', () => {
    expect([addMonths('2026-12', 1), addMonths('2027-01', -1), daysInMonth('2028-02')]).toEqual(['2027-01', '2026-12', 29])
    expect(monthRange('2026-12')).toEqual({ from: new Date('2026-12-01T05:00:00Z'), to: new Date('2027-01-01T05:00:00Z') })
    expect(['2026-13', '2026-1', 'x', undefined].some((m) => isMonth(m))).toBe(false)
  })
  it('ritmo de la meta según el día del mes', () => {
    expect([monthProgress('2026-11', '2026-12-10'), monthProgress('2026-12', '2026-12-31'), monthProgress('2027-01', '2026-12-10')]).toEqual([1, 1, 0])
    expect(goalStatus(50, 100, 0.5)).toBe('EN_RITMO')
    expect(goalStatus(49, 100, 0.5)).toBe('ATRASADA')
    expect(goalStatus(99, 100, 1)).toBe('NO_CUMPLIDA')
    expect(goalStatus(100, 100, 0.1)).toBe('CUMPLIDA')
    expect(goalStatus(10, null, 0.5)).toBe('SIN_META')
    expect([parseGoals('no es json'), parseGoals('[1]'), parseGoals('{"A":5,"B":"x","C":0}')]).toEqual([{}, {}, { A: 5 }])
  })
  it('CSV: decimales con coma y sin fórmulas de texto', () => {
    expect([csvCell(-0.35), csvCell('=1+1'), csvCell('a;"b"'), csvCell(null)]).toEqual(['-0,35', "'=1+1", '"a;""b"""', ''])
  })
})

describe.skipIf(!baseUrl)('Gerencia y Marketing (PostgreSQL real)', () => {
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
    for (const code of ['GERENCIA', 'MARKETING', 'ASESOR'] as const) await db.role.create({ data: { code, name: code } })
    await db.user.create({ data: { id: 'u-GERENCIA', email: 'gerencia@cs360.test', name: 'Gerencia', roleCode: 'GERENCIA' } })
    await db.employee.createMany({ data: [{ code: 'A01', label: 'Colaborador 1' }, { code: 'A02', label: 'Colaborador 2' }, { code: 'A03', label: 'Sin usuario' }] })
    for (const [id, code] of [['a1', 'A01'], ['a2', 'A02']]) await db.user.create({ data: { id, email: `${id}@cs360.test`, name: `Asesor ${code}`, roleCode: 'ASESOR', employeeCode: code } })
    const categoryId = (await db.productCategory.create({ data: { name: 'Frenos' } })).id
    await db.product.create({ data: { id: 'p1', sku: 'FR-001', name: 'Pastilla', categoryId, price: 100_000, cost: 60_000, taxRate: 19, stockOnHand: 10 } })
  }, 120_000)

  beforeEach(async () => {
    for (const t of ['AuditLog', 'Publication', 'Campaign', 'SystemSetting', 'Order', 'FollowUpTask', 'QuotationItem', 'Quotation', 'InventoryCountLine', 'InventoryCount']) await db.$executeRawUnsafe(`DELETE FROM "${t}"`)
  })
  afterAll(async () => {
    await db?.$disconnect()
    const { disconnectAll } = await import('../lib/plataforma/tenancy')
    await disconnectAll()
  })

  it('aprobaciones: el número coincide con la lista y el tope lo pone la línea de menor margen', async () => {
    const { countApprovals, pendingDiscounts, pendingDifferences } = await import('../lib/aprobaciones')
    await db.quotation.create({
      data: {
        number: 'COT-1', date: new Date(), channel: 'WhatsApp', status: 'ENVIADA', advisorCode: 'A01', subtotal: 100_000, tax: 19_000, total: 119_000,
        items: { create: { productId: 'p1', description: 'Pastilla', quantity: 1, unitPrice: 100_000, lineTotal: 100_000 } },
        tasks: { create: { title: 'Descuento 10 % COT-1', description: 'Volumen', dueDate: new Date(), createdById: 'a1' } },
      },
    })
    await db.inventoryCount.create({ data: { code: 'CNT-1', countDate: new Date(), lines: { create: { productId: 'p1', systemQty: 10, physicalQty: 8, difference: -2, status: 'EN_INVESTIGACION' } } } })
    expect(await countApprovals(gerencia)).toBe(2)
    // Coordinación aprueba descuentos, no ajustes de inventario.
    expect(await countApprovals(user('COORDINACION'))).toBe(1)
    expect(await countApprovals(marketing)).toBe(0)
    const [d] = await pendingDiscounts(gerencia)
    expect(d).toMatchObject({ number: 'COT-1', asked: 10, max: 25, requester: 'Asesor A01', reason: 'Volumen' })
    expect(Math.round(d.totalAfter)).toBe(107_100)
    expect((await pendingDifferences())[0]).toMatchObject({ value: -120_000, warehouse: 'Bodega principal' })
    const { buildMyDay } = await import('../lib/mi-dia')
    const tasks = await buildMyDay(gerencia)
    expect(tasks.filter((t) => t.href.includes('vista=aprobaciones')).map((t) => [t.key, t.count]).sort()).toEqual([['count', 1], ['discounts', 1]])
    expect(tasks.find((t) => t.key === 'goals')?.count).toBe(2)
  })

  it('metas: solo quien tiene permiso, sin borrar las de otros y contando las ventas del mes de Colombia', async () => {
    const { PATCH } = await import('../app/api/indicadores/metas-asesor/route')
    const { ownGoal, teamGoals } = await import('../lib/metas')
    expect((await call(user('COORDINACION'), PATCH, '', { mes: '2026-11', meta_A01: 1 })).status).toBe(403)
    expect((await call(gerencia, PATCH, '', { mes: '2026-13', meta_A01: 1 })).status).toBe(400)
    expect((await call(gerencia, PATCH, '', { mes: '2026-11', meta_A01: -5 })).status).toBe(400)
    expect((await call(gerencia, PATCH, '', { mes: '2026-11', meta_ZZ: 5 })).status).toBe(400)
    // Dos personas guardan asesores distintos a la vez: quedan las dos.
    const two = await Promise.all([call(gerencia, PATCH, '', { mes: '2026-11', meta_A01: '1000000' }), call(gerencia, PATCH, '', { mes: '2026-11', meta_A02: 500000 })])
    expect(two.map((r) => r.status)).toEqual([200, 200])
    const sale = async (n: string, date: string, code: string | null, status: 'CONFIRMADO' | 'CANCELADO' = 'CONFIRMADO') =>
      db.order.create({ data: { number: n, date: new Date(date), status, subtotal: 700_000, discount: 100_000, tax: 114_000, total: 714_000, ...(code ? { quotation: { create: { number: `COT-${n}`, date: new Date(date), channel: 'WhatsApp', status: 'CONVERTIDA', advisorCode: code } } } : {}) } })
    await sale('P1', '2026-12-01T04:30:00Z', 'A01') // 30 de noviembre, 11:30 p. m. en Colombia
    await sale('P2', '2026-12-01T05:30:00Z', 'A01') // ya es diciembre
    await sale('P3', '2026-11-10T15:00:00Z', 'A01', 'CANCELADO')
    await sale('P4', '2026-11-10T15:00:00Z', null)
    const t = await teamGoals('2026-11')
    expect(t.rows.map((r) => [r.code, r.goal, r.sales])).toEqual([['A01', 1_000_000, 600_000], ['A02', 500_000, 0]])
    expect(t.unassigned).toEqual({ sales: 600_000, orders: 1 })
    expect(await ownGoal('A01', '2026-11')).toMatchObject({ sales: 600_000, orders: 1, goal: 1_000_000 })
    expect(await ownGoal('A01', '2026-12')).toBeNull()
    // Vacío quita la meta de esa persona.
    await call(gerencia, PATCH, '', { mes: '2026-11', meta_A01: '' })
    expect((await teamGoals('2026-11')).rows.map((r) => r.goal)).toEqual([null, 500_000])
  })

  it('exportar: exige permiso, respeta el alcance y queda en la auditoría', async () => {
    const { GET } = await import('../app/api/dashboard/exportar/route')
    sesion.user = marketing
    expect((await GET()).status).toBe(403)
    sesion.user = gerencia
    const r = await GET()
    expect(r.headers.get('content-type')).toContain('text/csv')
    expect(await r.text()).toContain('Indicador;Valor;Variación;Comparación')
    expect(await db.auditLog.count({ where: { action: 'EXPORTAR_TABLERO' } })).toBe(1)
  })

  it('campaña: se edita con resultados, pero no el enlace ya compartido ni fechas al revés', async () => {
    const { PATCH } = await import('../app/api/marketing/campanas/[id]/route')
    await db.campaign.create({ data: { id: 'c1', code: 'CMP-01', name: 'Frenos', channel: 'Instagram', type: 'Pauta', startDate: new Date('2026-11-01T17:00:00Z'), endDate: new Date('2026-11-30T17:00:00Z'), clicks: 9 } })
    expect((await call(gerencia, PATCH, 'c1', { name: 'Otra' })).status).toBe(403)
    expect((await call(marketing, PATCH, 'zz', { name: 'Otra' })).status).toBe(404)
    expect((await call(marketing, PATCH, 'c1', { startDate: '2026-12-15' })).status).toBe(400)
    expect((await call(marketing, PATCH, 'c1', { startDate: '' })).status).toBe(400)
    expect((await call(marketing, PATCH, 'c1', { endDate: '', investment: '250000', reach: '1200', clicks: '', codigoEnlace: 'frenos-1' })).status).toBe(200)
    const c = await db.campaign.findUniqueOrThrow({ where: { id: 'c1' } })
    expect(c).toMatchObject({ name: 'Frenos', endDate: null, reach: 1200, clicks: null, utmCampaign: 'FRENOS-1' })
    expect(Number(c.investment)).toBe(250_000)
    expect((await call(marketing, PATCH, 'c1', { codigoEnlace: 'OTRO' })).status).toBe(409)
    // Las de correo las lleva el sistema.
    await db.campaign.create({ data: { id: 'c2', code: 'CMP-02', name: 'Correo', channel: 'Correo electrónico', type: 'Difusión', startDate: new Date() } })
    expect((await call(marketing, PATCH, 'c2', { clicks: 5 })).status).toBe(400)
    expect((await call(marketing, PATCH, 'c2', { name: 'Correo de fin de año' })).status).toBe(200)
  })

  it('publicaciones: se programan, los resultados llegan después y las pasadas no se quitan', async () => {
    const { POST } = await import('../app/api/marketing/publicaciones/route')
    const { PATCH, DELETE } = await import('../app/api/marketing/publicaciones/[id]/route')
    const day = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date(Date.now() + n * 86_400_000))
    const post = { date: day(3), network: 'Instagram', format: 'Reel', topic: 'Frenos', text: 'Revise sus frenos.', campaignId: '', paid: 'Sí' }
    expect((await call(gerencia, POST, '', post)).status).toBe(403)
    expect((await call(marketing, POST, '', { ...post, date: '' })).status).toBe(400)
    expect((await call(marketing, POST, '', { ...post, date: '2026-02-31x' })).status).toBe(400)
    expect((await call(marketing, POST, '', { ...post, campaignId: 'zz' })).status).toBe(400)
    expect((await call(marketing, POST, '', post)).status).toBe(201)
    const p = await db.publication.findFirstOrThrow()
    expect(p).toMatchObject({ code: 'P01', paid: true, campaignId: null, reach: null })
    expect((await call(marketing, PATCH, p.id, { reach: '50' })).status).toBe(400)
    expect((await call(marketing, PATCH, p.id, { date: day(-1), reach: '50', likes: '4', comments: '', shares: '1', saves: '' })).status).toBe(200)
    expect(await db.publication.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({ reach: 50, likes: 4, comments: null, interactions: 5, topic: 'Frenos' })
    expect((await call(marketing, DELETE, p.id)).status).toBe(409)
    await call(marketing, POST, '', post)
    const q = await db.publication.findFirstOrThrow({ where: { code: 'P02' } })
    expect((await call(marketing, DELETE, q.id)).status).toBe(200)
    expect(await db.publication.count()).toBe(1)
  })
})
