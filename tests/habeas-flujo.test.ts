// Ley 1581 contra un PostgreSQL real y DESECHABLE (nunca Supabase): radicación con plazo hábil, registro de
// autorizaciones, reporte para consultas y supresión (anonimizar sin soportes contables, bloquear con pedidos).
import { execSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '@prisma/client'

const baseUrl = process.env.TEST_DATABASE_URL

function withDb(u: string, name: string) {
  const url = new URL(u)
  url.pathname = `/${name}`
  return url.toString()
}

describe.skipIf(!baseUrl)('Ley 1581: solicitudes y autorizaciones (PostgreSQL real)', () => {
  let db: PrismaClient
  let P: typeof import('../lib/privacidad')
  let H: typeof import('../lib/habeas')
  const by = { id: '', name: 'Oficial de datos' }

  beforeAll(async () => {
    if (/supabase|pooler/i.test(baseUrl!)) throw new Error('TEST_DATABASE_URL debe ser una base local desechable, no Supabase.')
    const dbName = `${new URL(baseUrl!).pathname.slice(1) || 'cs360'}_habeas`
    const admin = new PrismaClient({ datasourceUrl: baseUrl })
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`)
    await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`)
    await admin.$disconnect()
    const url = withDb(baseUrl!, dbName)
    execSync('npx prisma db push --skip-generate', { env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }, stdio: 'pipe' })
    process.env.DATABASE_URL = url
    delete process.env.RESEND_API_KEY
    delete process.env.MAKE_WEBHOOK_URL
    db = new PrismaClient({ datasourceUrl: url })
    P = await import('../lib/privacidad')
    H = await import('../lib/habeas')
    await db.role.createMany({ data: [{ code: 'ADMIN', name: 'Administrador' }, { code: 'CLIENTE', name: 'Cliente' }] })
    by.id = (await db.user.create({ data: { email: 'datos@cs360.test', name: by.name, roleCode: 'ADMIN' } })).id
  }, 120_000)

  afterAll(async () => {
    await db?.$disconnect()
  })

  it('radica con consecutivo, vínculo por documento, plazo hábil y aviso al personal', async () => {
    const c = await db.customer.create({ data: { code: 'C900', name: 'Ana Prueba', type: 'PARTICULAR', documentNumber: '1036654321', email: 'ana@prueba.test' } })
    const a = await H.radicarSolicitud({ tipo: 'CONSULTA', nombre: 'Ana Prueba', tipoDocumento: 'CC', documento: '1036654321', correo: 'ana@prueba.test', relacion: 'TITULAR', descripcion: 'Quiero saber qué datos tienen.', canal: 'Formulario web' })
    const b = await H.radicarSolicitud({ tipo: 'SUPRESION', nombre: 'Otra Persona', tipoDocumento: 'CC', documento: '99999', telefono: '3000000000', relacion: 'TITULAR', descripcion: 'Borrar mis datos por favor.', canal: 'Teléfono' })
    expect(a.code).toBe('HD-0001')
    expect(b.code).toBe('HD-0002')
    expect(a.customerId).toBe(c.id)
    expect(b.customerId).toBeNull()
    const row = await db.habeasRequest.findUniqueOrThrow({ where: { id: a.id } })
    expect(row.dueAt!.getTime()).toBeGreaterThan(row.receivedAt.getTime() + 13 * 86_400_000) // 10 hábiles ≥ 14 días calendario
    expect(await db.notification.count({ where: { type: 'HABEAS' } })).toBe(2) // un aviso por solicitud al ADMIN
  })

  it('registra autorizaciones con versión y arma el reporte del titular', async () => {
    const c = await db.customer.findUniqueOrThrow({ where: { code: 'C900' } })
    await P.recordConsent(db, { customerId: c.id, purpose: 'TRATAMIENTO', status: 'OTORGADA', channel: 'Formulario web', ip: '181.10.20.30' })
    await P.recordConsent(db, { customerId: c.id, purpose: 'PROMOCIONES', status: 'OTORGADA', channel: 'Formulario web' })
    await P.recordConsent(db, { customerId: c.id, purpose: 'PROMOCIONES', status: 'REVOCADA', channel: 'Enlace de baja' })
    const regs = await db.dataConsent.findMany({ where: { customerId: c.id } })
    expect(regs.every((r) => r.policyVersion === '1.0')).toBe(true)
    const rep = await P.reporteTitular(c.id)
    expect(rep).toContain('Ana Prueba')
    expect(rep).toContain('Ofertas y promociones por correo: Revocada')
    expect(rep).toContain('Tratamiento para cotizaciones, pedidos y atención: Otorgada')
  })

  it('supresión sin soportes contables: anonimiza, borra vehículos y notas y cierra el portal', async () => {
    const c = await db.customer.findUniqueOrThrow({ where: { code: 'C900' } })
    await db.customerVehicle.create({ data: { customerId: c.id, make: 'Chevrolet', model: 'Spark', plate: 'ABC123' } })
    await db.customerNote.create({ data: { customerId: c.id, content: 'Cliente frecuente' } })
    await db.user.create({ data: { email: 'ana@prueba.test', name: 'Ana Prueba', roleCode: 'CLIENTE', customerId: c.id, password: 'x' } })
    const req = await db.habeasRequest.findFirstOrThrow({ where: { code: 'HD-0001' } })
    const r = await db.$transaction((tx) => P.suprimirTitular(tx, c.id, { requestId: req.id, by }))
    expect(r.modo).toBe('ANONIMIZAR')
    const after = await db.customer.findUniqueOrThrow({ where: { id: c.id } })
    expect(after.name).toBe('Titular suprimido C900')
    expect([after.email, after.phone, after.documentNumber]).toEqual([null, null, null])
    expect(after.deletedAt).not.toBeNull()
    expect(await db.customerVehicle.count({ where: { customerId: c.id } })).toBe(0)
    expect(await db.customerNote.count({ where: { customerId: c.id } })).toBe(0)
    const u = await db.user.findFirstOrThrow({ where: { customerId: c.id } })
    expect(u.active).toBe(false)
    expect(u.email).toMatch(/^suprimido-.*@invalid\.local$/)
    expect(await db.dataConsent.count({ where: { customerId: c.id, status: 'REVOCADA', requestId: req.id } })).toBe(3)
  })

  it('supresión con pedidos: bloquea, revoca finalidades comerciales y conserva los datos', async () => {
    const c = await db.customer.create({ data: { code: 'C901', name: 'Taller Con Pedidos', type: 'TALLER', email: 't@prueba.test', commPreferences: 'Promociones por correo: autorizado' } })
    await db.order.create({ data: { number: 'PED-9001', date: new Date(), customerId: c.id, status: 'ENTREGADO', total: 100000 } })
    const req = await db.habeasRequest.findFirstOrThrow({ where: { code: 'HD-0002' } })
    const r = await db.$transaction((tx) => P.suprimirTitular(tx, c.id, { requestId: req.id, by }))
    expect(r.modo).toBe('BLOQUEAR')
    const after = await db.customer.findUniqueOrThrow({ where: { id: c.id } })
    expect(after.name).toBe('Taller Con Pedidos')
    expect(after.active).toBe(false)
    expect(after.commPreferences).toContain('Promociones por correo: retirado')
    expect(await db.dataConsent.count({ where: { customerId: c.id, status: 'REVOCADA' } })).toBe(2)
  })
})
