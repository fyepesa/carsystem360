// Usuarios, contraseñas y filtros de auditoría (paso 6, Administrador).
import { execSync } from 'node:child_process'
import bcrypt from 'bcryptjs'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '@prisma/client'
import type { CurrentUser } from '../lib/authz'
import { auditFilters, auditWhere, detailText } from '../lib/auditoria'
import { claveEmail } from '../lib/email-templates'

const sesion = vi.hoisted(() => ({ user: null as unknown, token: null as unknown }))
vi.mock('@/auth', () => ({ auth: async () => sesion.token }))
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

describe('Filtros de auditoría', () => {
  it('descarta valores inválidos y toma días completos de Colombia', () => {
    const f = auditFilters({ usuario: ' ana ', accion: "x' OR 1=1", entidad: 'User', desde: '2026-02-31', hasta: '2026-12-23' })
    expect(f).toEqual({ usuario: 'ana', accion: '', entidad: 'User', desde: '', hasta: '2026-12-23' })
    expect(auditWhere(f).createdAt).toEqual({ lt: new Date('2026-12-24T05:00:00.000Z') })
  })
  it('oculta los contadores internos salvo que se elijan', () => {
    expect(auditWhere(auditFilters({})).entity).toEqual({ notIn: ['Limite', 'LoginIP'] })
    expect(auditWhere(auditFilters({ entidad: 'Limite' })).entity).toBe('Limite')
  })
  it('resume el detalle', () => {
    expect(detailText({ a: 1, b: { c: 2 } }, 50)).toBe('a: 1 · b: {"c":2}')
    expect(detailText(null, 50)).toBe('')
  })
})

it('el correo de contraseña escapa el nombre y lleva el enlace', () => {
  const m = claveEmail({ para: 'x@y.test', nombre: '<b>Ana</b>', enlace: 'https://x.test/restablecer#abc', vigencia: '60 minutos', porAdministrador: false })
  expect(m.html).not.toContain('<b>Ana')
  expect(m.texto).toContain('https://x.test/restablecer#abc')
})

const baseUrl = process.env.TEST_DATABASE_URL
describe.skipIf(!baseUrl)('Rutas (PostgreSQL real)', () => {
  let db: PrismaClient
  const vieja = ['clave', 'vieja', '1'].join('-')
  const nueva = ['clave', 'nueva', '2'].join('-')
  const usuario = (x: Partial<CurrentUser> = {}): CurrentUser => ({
    id: 'u-admin', name: 'Admin', email: 'admin@cs360.test', role: 'ADMIN', employeeCode: null, customerId: null, companyId: 'principal', companyName: 'CS',
    permissions: ['users.manage', 'audit.view'], modules: [], isPlatformAdmin: true, ...x,
  })
  const req = (body: unknown, method = 'POST') => new Request('http://localhost/x', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const p = (id: string) => ({ params: Promise.resolve({ id }) })
  const editar = async (id: string, body: unknown) => (await import('../app/api/usuarios/[id]/route')).PATCH(req(body, 'PATCH'), p(id))
  const enlace = async (id: string) => (await import('../app/api/usuarios/[id]/clave/route')).POST(req({}), p(id))
  const restablecer = async (token: string, password: string) => (await import('../app/api/cuenta/restablecer/route')).POST(req({ token, password }))
  const claveDe = async (id: string) => (await db.user.findUniqueOrThrow({ where: { id } })).password!

  beforeAll(async () => {
    if (/supabase|pooler/i.test(baseUrl!)) throw new Error('TEST_DATABASE_URL debe ser una base local desechable, no Supabase.')
    const url = new URL(baseUrl!)
    const dbName = `${url.pathname.slice(1) || 'cs360'}_usuarios`
    const admin = new PrismaClient({ datasourceUrl: baseUrl })
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`)
    await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`)
    await admin.$disconnect()
    url.pathname = `/${dbName}`
    execSync('npx prisma db push --skip-generate', { env: { ...process.env, DATABASE_URL: url.toString(), DIRECT_URL: url.toString() }, stdio: 'pipe' })
    process.env.DATABASE_URL = url.toString()
    delete process.env.RESEND_API_KEY
    delete process.env.MAKE_WEBHOOK_URL
    db = new PrismaClient({ datasourceUrl: url.toString() })
    for (const code of ['ADMIN', 'ASESOR', 'BODEGA', 'COORDINACION', 'CLIENTE']) await db.role.create({ data: { code, name: code } })
    for (const code of ['A01', 'A02']) await db.employee.create({ data: { code, label: code } })
    await db.customer.create({ data: { id: 'c1', code: 'C001', name: 'Taller', type: 'TALLER' } })
    const password = await bcrypt.hash(vieja, 4)
    await db.user.create({ data: { id: 'u-admin', email: 'admin@cs360.test', name: 'Admin', roleCode: 'ADMIN', password } })
    await db.user.create({ data: { id: 'u-bodega', email: 'bodega@cs360.test', name: 'Bodega', roleCode: 'BODEGA', phone: '300', password } })
    await db.user.create({ data: { id: 'u-a1', email: 'a1@cs360.test', name: 'Asesor', roleCode: 'ASESOR', employeeCode: 'A01', password } })
  }, 120_000)
  afterEach(() => vi.unstubAllEnvs())
  afterAll(async () => {
    await db?.$disconnect()
    await (await import('../lib/plataforma/tenancy')).disconnectAll()
  })

  it('edita datos, rol y vínculo, y deja en auditoría lo que cambió', async () => {
    sesion.user = usuario()
    expect((await editar('u-bodega', { roleCode: 'ASESOR' })).status).toBe(400) // falta el colaborador
    expect((await editar('u-bodega', { roleCode: 'ASESOR', employeeCode: 'A01' })).status).toBe(409)
    expect((await editar('u-bodega', { email: 'a1@cs360.test' })).status).toBe(409)
    expect((await editar('u-bodega', {})).status).toBe(400)
    const r = await editar('u-bodega', { name: 'Beto', email: 'BETO@cs360.test', phone: '', roleCode: 'ASESOR', employeeCode: 'A02', customerCode: '' })
    expect(r.status, JSON.stringify(await r.clone().json())).toBe(200)
    expect(await db.user.findUniqueOrThrow({ where: { id: 'u-bodega' } })).toMatchObject({ name: 'Beto', email: 'beto@cs360.test', phone: null, roleCode: 'ASESOR', employeeCode: 'A02', active: true })
    const log = await db.auditLog.findFirstOrThrow({ where: { action: 'EDITAR_USUARIO' } })
    expect(log.details).toMatchObject({ rol: 'BODEGA → ASESOR', email: 'bodega@cs360.test → beto@cs360.test', telefono: '300 → vacío' })
  })

  it('al pasar a Cliente exige una ficha libre y suelta el colaborador; al volver suelta la ficha', async () => {
    sesion.user = usuario()
    expect((await editar('u-bodega', { roleCode: 'CLIENTE' })).status).toBe(400)
    expect((await editar('u-bodega', { roleCode: 'CLIENTE', customerCode: 'NO' })).status).toBe(400)
    expect((await editar('u-bodega', { roleCode: 'CLIENTE', customerCode: 'C001' })).status).toBe(200)
    expect(await db.user.findUniqueOrThrow({ where: { id: 'u-bodega' } })).toMatchObject({ customerId: 'c1', employeeCode: null })
    expect((await editar('u-bodega', { roleCode: 'BODEGA' })).status).toBe(200)
    expect((await db.user.findUniqueOrThrow({ where: { id: 'u-bodega' } })).customerId).toBeNull()
  })

  it('protege a los administradores y evita que alguien cambie su propio rol', async () => {
    sesion.user = usuario()
    expect((await editar('u-admin', { roleCode: 'BODEGA' })).status).toBe(400)
    sesion.user = usuario({ id: 'u-a1', role: 'COORDINACION' })
    expect((await editar('u-admin', { name: 'Otro' })).status).toBe(403)
    expect((await editar('u-bodega', { roleCode: 'ADMIN' })).status).toBe(403)
    expect((await enlace('u-admin')).status).toBe(403)
    // Quien ya no es administrador en la base no deja la empresa sin ninguno.
    sesion.user = usuario({ id: 'otro' })
    expect((await editar('u-admin', { roleCode: 'BODEGA' })).status).toBe(400)
    expect((await editar('u-admin', { active: false })).status).toBe(400)
  })

  it('el enlace sirve una sola vez, no se guarda en claro y vence', async () => {
    sesion.user = usuario()
    const r = (await (await enlace('u-a1')).json()) as { link: string; sent: boolean }
    expect(r.sent).toBe(false)
    const token = r.link.split('#')[1]
    expect(await db.verificationToken.count({ where: { token } })).toBe(0)
    expect(JSON.stringify(await db.auditLog.findMany())).not.toContain(token)
    expect(JSON.stringify(await db.integrationEvent.findMany())).not.toContain(token)
    expect(await bcrypt.compare(vieja, await claveDe('u-a1'))).toBe(true)
    // Dos peticiones a la vez: solo una lo logra.
    const both = await Promise.all([restablecer(token, nueva), restablecer(token, nueva)])
    expect(both.map((x) => x.status).sort()).toEqual([200, 410])
    expect(await bcrypt.compare(nueva, await claveDe('u-a1'))).toBe(true)

    const otro = ((await (await enlace('u-a1')).json()) as { link: string }).link.split('#')[1]
    await db.verificationToken.updateMany({ data: { expires: new Date(Date.now() - 1000) } })
    expect((await restablecer(otro, vieja)).status).toBe(410)
  })

  it('cambiar el correo o desactivar al usuario anula sus enlaces', async () => {
    sesion.user = usuario()
    const a = ((await (await enlace('u-a1')).json()) as { link: string }).link.split('#')[1]
    expect((await editar('u-a1', { email: 'a1b@cs360.test' })).status).toBe(200)
    expect((await restablecer(a, vieja)).status).toBe(410)
    const b = ((await (await enlace('u-a1')).json()) as { link: string }).link.split('#')[1]
    expect((await editar('u-a1', { active: false })).status).toBe(200)
    expect((await restablecer(b, vieja)).status).toBe(410)
    expect((await enlace('u-a1')).status).toBe(400)
    expect((await editar('u-a1', { active: true })).status).toBe(200)
  })

  it('la recuperación solo crea enlace para cuentas activas', async () => {
    const { requestRecovery } = await import('../lib/clave')
    await db.verificationToken.deleteMany()
    await requestRecovery('no-existe@cs360.test')
    expect(await db.verificationToken.count()).toBe(0)
    await requestRecovery(' A1B@cs360.test ')
    expect(await db.verificationToken.count()).toBe(1)
  })

  it('cambiar la propia contraseña exige la actual y cierra las sesiones anteriores', async () => {
    const { PATCH } = await import('../app/api/cuenta/clave/route')
    const { getUserState } = await import('../lib/authz')
    const { passwordStamp } = await import('../lib/clave')
    const stamp = passwordStamp(await claveDe('u-bodega'))
    sesion.token = { user: { id: 'u-bodega', stamp } }
    expect((await getUserState()).status).toBe('ok')
    sesion.user = usuario({ id: 'u-bodega', role: 'BODEGA', permissions: [] })
    expect((await PATCH(req({ actual: 'otra-clave', nueva }, 'PATCH'))).status).toBe(400)
    expect((await PATCH(req({ actual: vieja, nueva: 'corta' }, 'PATCH'))).status).toBe(400)
    expect((await PATCH(req({ actual: vieja, nueva }, 'PATCH'))).status).toBe(200)
    expect((await getUserState()).status).toBe('anon')
    sesion.token = { user: { id: 'u-bodega' } } // sesión anterior a este control
    expect((await getUserState()).status).toBe('ok')
    sesion.token = null
  })

  it('las cuentas de demostración no cambian de contraseña mientras el panel esté activo', async () => {
    const { PATCH } = await import('../app/api/cuenta/clave/route')
    await db.user.create({ data: { id: 'u-demo', email: 'bodega@carsystem.com', roleCode: 'BODEGA', password: await bcrypt.hash(vieja, 4) } })
    vi.stubEnv('NEXT_PUBLIC_SHOW_DEMO_ACCOUNTS', 'true')
    vi.stubEnv('NEXT_PUBLIC_DEMO_PASSWORD', vieja)
    sesion.user = usuario({ id: 'u-demo', email: 'bodega@carsystem.com' })
    expect((await PATCH(req({ actual: vieja, nueva }, 'PATCH'))).status).toBe(403)
    sesion.user = usuario()
    expect((await enlace('u-demo')).status).toBe(403)
    expect((await editar('u-demo', { email: 'x@cs360.test' })).status).toBe(403)
    sesion.user = usuario({ id: 'demo', email: 'admin@carsystem.com' })
    expect((await enlace('u-admin')).status).toBe(403)
  })

  it('descarga la auditoría filtrada y registra la descarga', async () => {
    sesion.user = usuario()
    const { GET } = await import('../app/api/auditoria/exportar/route')
    const r = await GET(new Request('http://localhost/api/auditoria/exportar?accion=EDITAR_USUARIO'))
    const lines = (await r.text()).split('\r\n')
    expect(lines.length).toBe(1 + (await db.auditLog.count({ where: { action: 'EDITAR_USUARIO' } })))
    expect(lines.slice(1).every((l) => l.includes('EDITAR_USUARIO'))).toBe(true)
    expect(await db.auditLog.count({ where: { action: 'EXPORTAR_AUDITORIA' } })).toBe(1)
    sesion.user = usuario({ permissions: [] })
    expect((await GET(new Request('http://localhost/x'))).status).toBe(403)
  })
})
