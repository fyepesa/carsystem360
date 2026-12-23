// Asesor y Coordinación: ficha y edición de clientes, agenda de seguimiento, reasignación y descuentos con aprobación.
import { execSync } from 'node:child_process'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '@prisma/client'
import type { CurrentUser } from '../lib/authz'
import { ROLE_CODES, permissionsFor, type RoleCode } from '../lib/rbac'
import { discountFromTitle, discountTitle, followUpTitle } from '../lib/seguimiento'

const sesion = vi.hoisted(() => {
  // El cliente de Prisma se crea al importar las librerías: la base de esta prueba se fija antes.
  if (process.env.TEST_DATABASE_URL) {
    const url = new URL(process.env.TEST_DATABASE_URL)
    url.pathname = `/${url.pathname.slice(1) || 'cs360'}_seguimiento`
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
const asesor = user('ASESOR', { employeeCode: 'A01' })
const asesor2 = user('ASESOR', { id: 'u-ASESOR2', employeeCode: 'A02' })
const coord = user('COORDINACION')
const day = (n: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date(Date.now() + n * 86_400_000))

describe('Títulos de seguimiento', () => {
  it('un seguimiento manual no se confunde con un recordatorio automático ni con un descuento', () => {
    expect(followUpTitle('recordatorio de pago')).toBe('Seguimiento: recordatorio de pago')
    expect(discountFromTitle(followUpTitle('Descuento 10 % para el cliente'))).toBeNull()
    expect(followUpTitle('Llamar al cliente')).toBe('Llamar al cliente')
  })
  it('la solicitud conserva el porcentaje', () => {
    expect(discountFromTitle(discountTitle(7.5, 'COT-1'))).toBe(7.5)
    expect(discountFromTitle('Llamar al cliente')).toBeNull()
  })
})

describe.skipIf(!baseUrl)('Con base de datos', () => {
  let db: PrismaClient
  type Handler = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>
  const call = async (as: CurrentUser, handler: unknown, id: string, body: unknown) => {
    sesion.user = as
    const r = await (handler as Handler)(new Request('http://localhost/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) })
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
    for (const code of ['A01', 'A02']) await db.employee.create({ data: { code, label: `Colaborador ${code}` } })
    for (const code of ROLE_CODES) {
      await db.role.create({ data: { code, name: code } })
      await db.user.create({ data: { id: `u-${code}`, email: `${code}@cs360.test`, name: code, roleCode: code, employeeCode: code === 'ASESOR' ? 'A01' : null } })
    }
    await db.user.create({ data: { id: 'u-ASESOR2', email: 'asesor2@cs360.test', name: 'ASESOR2', roleCode: 'ASESOR', employeeCode: 'A02' } })
    const categoryId = (await db.productCategory.create({ data: { name: 'Frenos' } })).id
    // Margen de lista 40 %; con el mínimo de 15 % por defecto el descuento máximo es 29,41 %.
    await db.product.create({ data: { id: 'p1', sku: 'FR-001', name: 'Pastilla', categoryId, price: 100_000, cost: 60_000, taxRate: 19, stockOnHand: 10 } })
  }, 120_000)

  beforeEach(async () => {
    await db.notification.deleteMany()
    await db.followUpTask.deleteMany()
    await db.quotationStatusHistory.deleteMany()
    await db.quotation.deleteMany()
    await db.customerNote.deleteMany()
    await db.customer.deleteMany()
    await db.customer.create({ data: { id: 'c1', code: 'C001', name: 'Taller Uno', type: 'TALLER', phone: '3001112233', city: 'Medellín', createdById: 'u-ASESOR' } })
    await db.customer.create({ data: { id: 'c2', code: 'C002', name: 'Taller Dos', type: 'TALLER', phone: '3004445566', createdById: 'u-ASESOR2' } })
    await db.quotation.create({
      data: {
        id: 'q1', number: 'COT-1', date: new Date(), channel: 'WhatsApp', advisorCode: 'A01', customerId: 'c1', status: 'ENVIADA', subtotal: 200_000, tax: 38_000, total: 238_000,
        items: { create: { productId: 'p1', description: 'Pastilla', quantity: 2, unitPrice: 100_000, lineTotal: 200_000 } },
      },
    })
  })
  afterAll(async () => {
    await db?.$disconnect()
    const { disconnectAll } = await import('../lib/plataforma/tenancy')
    await disconnectAll()
  })

  it('editar cliente: solo la cartera propia, sin duplicar, y vacío borra el dato', async () => {
    const { PATCH } = await import('../app/api/crm/clientes/[id]/route')
    expect((await call(asesor, PATCH, 'c2', { city: 'Bello' })).status).toBe(404)
    expect((await call(user('GERENCIA'), PATCH, 'c1', { city: 'Bello' })).status).toBe(403)
    expect((await call(asesor, PATCH, 'c1', { name: 'taller dos' })).status).toBe(409)
    expect((await call(asesor, PATCH, 'c1', { phone: '3004445566' })).status).toBe(409)
    expect((await call(asesor, PATCH, 'c1', { phone: '3001112233' })).body.error).toMatch(/No hay cambios/)
    expect((await call(asesor, PATCH, 'c1', { city: '', contactName: 'Persona Prueba', creditLimit: 9_000_000 })).status).toBe(200)
    expect(await db.customer.findUnique({ where: { id: 'c1' } })).toMatchObject({ name: 'Taller Uno', phone: '3001112233', city: null, contactName: 'Persona Prueba', creditLimit: null })
    // La auditoría guarda qué campos cambiaron, no los datos personales.
    const log = await db.auditLog.findFirstOrThrow({ where: { action: 'EDITAR_CLIENTE' }, orderBy: { createdAt: 'desc' } })
    expect(JSON.stringify(log.details)).not.toContain('Persona Prueba')
  })

  it('notas y vehículos: solo en la cartera propia', async () => {
    const notas = (await import('../app/api/crm/clientes/[id]/notas/route')).POST
    const vehiculos = (await import('../app/api/crm/clientes/[id]/vehiculos/route')).POST
    expect((await call(asesor, notas, 'c1', { content: 'Prefiere WhatsApp' })).status).toBe(201)
    expect((await call(asesor, notas, 'c2', { content: 'Prefiere WhatsApp' })).status).toBe(404)
    expect((await call(asesor, vehiculos, 'c1', { make: 'Mazda', model: '3', year: '2020', plate: 'abc-123' })).status).toBe(201)
    expect((await call(asesor, vehiculos, 'c1', { make: 'Mazda', model: '3', plate: 'ABC123' })).status).toBe(409)
  })

  it('el asesor programa lo suyo; solo Coordinación asigna a otros', async () => {
    const { POST } = await import('../app/api/crm/tareas/route')
    const t = { title: 'Llamar', dueDate: day(0), customerId: 'c1' }
    expect((await call(asesor, POST, '', t)).status).toBe(201)
    expect((await call(asesor, POST, '', { ...t, customerId: 'c2' })).status).toBe(404)
    expect((await call(asesor, POST, '', { ...t, assignedToId: 'u-ASESOR2' })).status).toBe(403)
    expect((await call(asesor, POST, '', { ...t, dueDate: day(-1) })).status).toBe(400)
    expect((await call(coord, POST, '', { ...t, assignedToId: 'u-BODEGA' })).status).toBe(400)
    expect(await db.notification.count()).toBe(0)
    expect((await call(coord, POST, '', { ...t, assignedToId: 'u-ASESOR2' })).status).toBe(201)
    expect(await db.notification.findMany({ select: { userId: true } })).toEqual([{ userId: 'u-ASESOR2' }])
    // Con el seguimiento a su cargo, el segundo asesor puede abrir la ficha del cliente.
    const { crmScope } = await import('../lib/scope')
    const visible = await db.customer.findMany({ where: crmScope(asesor2), orderBy: { code: 'asc' }, select: { id: true } })
    expect(visible.map((c) => c.id)).toEqual(['c1', 'c2'])
    // «Mi día» cuenta lo de cada uno.
    const { buildMyDay } = await import('../lib/mi-dia')
    const due = async (u: CurrentUser) => (await buildMyDay(u)).find((x) => x.key === 'followups')?.count
    expect([await due(asesor), await due(asesor2), await due(coord)]).toEqual([1, 1, 0])
  })

  it('cerrar deja el resultado y programa el siguiente; no se cierra dos veces ni lo cierra otro', async () => {
    const { PATCH } = await import('../app/api/crm/tareas/[id]/route')
    await db.followUpTask.create({ data: { id: 't1', title: 'Llamar', dueDate: new Date(), customerId: 'c1', assignedToId: 'u-ASESOR' } })
    const close = { accion: 'CERRAR', estado: 'COMPLETADA', resultado: 'Pidió esperar', proximo: day(3) }
    expect((await call(asesor2, PATCH, 't1', close)).status).toBe(404)
    expect((await call(user('GERENCIA'), PATCH, 't1', close)).status).toBe(403)
    expect((await call(asesor, PATCH, 't1', { ...close, resultado: '' })).status).toBe(400)
    expect((await call(asesor, PATCH, 't1', close)).status).toBe(200)
    expect((await call(asesor, PATCH, 't1', close)).status).toBe(409)
    const all = await db.followUpTask.findMany({ orderBy: { createdAt: 'asc' } })
    expect(all.map((t) => [t.title, t.status, t.assignedToId])).toEqual([['Llamar', 'COMPLETADA', 'u-ASESOR'], ['Llamar', 'PENDIENTE', 'u-ASESOR']])
    expect(all[0].description).toContain('Resultado: Pidió esperar')
    expect((await call(asesor, PATCH, all[1].id, { accion: 'REPROGRAMAR', dueDate: day(5), assignedToId: 'u-ASESOR2' })).status).toBe(403)
    expect((await call(coord, PATCH, all[1].id, { accion: 'REPROGRAMAR', dueDate: day(5), assignedToId: 'u-ASESOR2' })).status).toBe(200)
    expect((await db.followUpTask.findUniqueOrThrow({ where: { id: all[1].id } })).assignedToId).toBe('u-ASESOR2')
  })

  it('reasignar pasa la cotización y sus seguimientos, y avisa al nuevo asesor', async () => {
    const { PATCH } = await import('../app/api/cotizaciones/[id]/asesor/route')
    await db.followUpTask.create({ data: { id: 't1', title: 'Llamar', dueDate: new Date(), quotationId: 'q1', assignedToId: 'u-ASESOR' } })
    expect((await call(asesor, PATCH, 'q1', { asesor: 'A02' })).status).toBe(403)
    expect((await call(coord, PATCH, 'q1', { asesor: 'A99' })).status).toBe(400)
    expect((await call(coord, PATCH, 'q1', { asesor: 'A02' })).status).toBe(200)
    expect((await db.quotation.findUniqueOrThrow({ where: { id: 'q1' } })).advisorCode).toBe('A02')
    expect((await db.followUpTask.findUniqueOrThrow({ where: { id: 't1' } })).assignedToId).toBe('u-ASESOR2')
    expect(await db.notification.findMany({ select: { userId: true } })).toEqual([{ userId: 'u-ASESOR2' }])
    await db.quotation.update({ where: { id: 'q1' }, data: { status: 'RECHAZADA' } })
    expect((await call(coord, PATCH, 'q1', { asesor: 'A01' })).status).toBe(409)
  })

  it('descuento: el asesor lo pide, Gerencia lo aprueba y los totales se recalculan', async () => {
    const { POST, PATCH } = await import('../app/api/cotizaciones/[id]/descuento/route')
    expect((await call(asesor2, POST, 'q1', { descuento: 5, motivo: 'Volumen' })).status).toBe(403)
    expect((await call(asesor, POST, 'q1', { descuento: 10, motivo: 'Volumen' })).status).toBe(201)
    expect((await call(asesor, POST, 'q1', { descuento: 12, motivo: 'Volumen' })).status).toBe(409)
    // Pedir no cambia el precio.
    expect(Number((await db.quotation.findUniqueOrThrow({ where: { id: 'q1' } })).total)).toBe(238_000)
    expect((await db.notification.findMany({ select: { userId: true } })).map((n) => n.userId).sort()).toEqual(['u-COORDINACION', 'u-GERENCIA'])
    const { buildMyDay } = await import('../lib/mi-dia')
    expect((await buildMyDay(user('GERENCIA'))).find((t) => t.key === 'discounts')?.count).toBe(1)

    expect((await call(asesor, PATCH, 'q1', { decision: 'APROBAR' })).status).toBe(403)
    // Por encima del margen mínimo no se aprueba y nada queda a medias.
    expect((await call(user('GERENCIA'), PATCH, 'q1', { decision: 'APROBAR', descuento: 35 })).status).toBe(409)
    expect(Number((await db.quotationItem.findFirstOrThrow({ where: { quotationId: 'q1' } })).discountPct)).toBe(0)
    expect((await call(user('GERENCIA'), PATCH, 'q1', { decision: 'APROBAR' })).status).toBe(200)
    const q = await db.quotation.findUniqueOrThrow({ where: { id: 'q1' }, include: { items: true } })
    expect([q.subtotal, q.discount, q.tax, q.total, q.items[0].lineTotal].map(Number)).toEqual([200_000, 20_000, 34_200, 214_200, 180_000])
    expect((await call(coord, PATCH, 'q1', { decision: 'APROBAR' })).status).toBe(409)
    expect(await db.notification.count({ where: { userId: 'u-ASESOR', type: 'DESCUENTO_RESUELTO' } })).toBe(1)
    // No se puede bajar un descuento ya dado pidiendo uno menor.
    expect((await call(asesor, POST, 'q1', { descuento: 5, motivo: 'Volumen' })).status).toBe(409)
  })

  it('descuento rechazado: exige motivo y conserva el precio; Coordinación lo aplica directo', async () => {
    const { POST, PATCH } = await import('../app/api/cotizaciones/[id]/descuento/route')
    await call(asesor, POST, 'q1', { descuento: 10, motivo: 'Volumen' })
    expect((await call(coord, PATCH, 'q1', { decision: 'RECHAZAR' })).status).toBe(400)
    expect((await call(coord, PATCH, 'q1', { decision: 'RECHAZAR', nota: 'Ya está en oferta' })).status).toBe(200)
    expect(Number((await db.quotation.findUniqueOrThrow({ where: { id: 'q1' } })).total)).toBe(238_000)
    expect((await call(coord, POST, 'q1', { descuento: 10, motivo: 'Cliente frecuente' })).status).toBe(200)
    expect(Number((await db.quotation.findUniqueOrThrow({ where: { id: 'q1' } })).total)).toBe(214_200)
    expect(await db.followUpTask.count({ where: { status: 'PENDIENTE' } })).toBe(0)
  })

  it('la agenda no mezcla recordatorios automáticos ni descuentos, y cada asesor ve lo suyo', async () => {
    const { taskScope } = await import('../lib/seguimiento')
    await db.followUpTask.createMany({ data: [
      { title: 'Llamar', dueDate: new Date(), assignedToId: 'u-ASESOR' }, { title: 'Visitar', dueDate: new Date(), assignedToId: 'u-ASESOR2' },
      { title: 'Recordatorio 1/2 COT-1', dueDate: new Date(), quotationId: 'q1' }, { title: discountTitle(5, 'COT-1'), dueDate: new Date(), quotationId: 'q1' },
    ] })
    expect(await db.followUpTask.count({ where: taskScope(asesor) })).toBe(1)
    expect(await db.followUpTask.count({ where: taskScope(coord) })).toBe(2)
  })
})
