// Revisión de seguridad 2026-12-22: cada prueba reproduce una falla encontrada y comprueba que quedó cerrada.
import { execSync } from 'node:child_process'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '@prisma/client'
import type { CurrentUser } from '../lib/authz'
import { ChannelApiError, wooConnector } from '../lib/canales/conectores'
import { isPrivateIp } from '../lib/canales/red'
import { isShopifyAdminUrl, normalizeStoreUrl } from '../lib/canales/reglas'
import { currentProvider } from '../lib/integraciones/factura-electronica'
import { connectorFor } from '../lib/integraciones/software-contable'
import { matchPublicCustomer } from '../lib/request-rules'

const sesion = vi.hoisted(() => ({ user: null as unknown }))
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

describe('Direcciones de tiendas en línea (SSRF)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('rechaza direcciones IP y nombres de redes internas', () => {
    for (const u of ['https://172.16.0.9', 'https://100.64.0.1', 'https://0.0.0.0', 'https://2130706433', 'https://[::ffff:127.0.0.1]', 'https://localhost.', 'https://api.internal', 'https://nas.local'])
      expect(normalizeStoreUrl(u), u).toBeNull()
    expect(normalizeStoreUrl('https://10.repuestos.com')).toBe('https://10.repuestos.com')
  })

  it('reconoce direcciones privadas, locales y de metadatos', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.31.0.1', '192.168.1.1', '169.254.169.254', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', 'no-es-ip']) expect(isPrivateIp(ip), ip).toBe(true)
    for (const ip of ['23.227.38.65', '172.32.0.1', '2606:4700::1111']) expect(isPrivateIp(ip), ip).toBe(false)
  })

  it('no sigue redirecciones: una tienda no puede desviar la consulta a la red interna', async () => {
    const f = vi.fn(async (...args: [string, RequestInit]) => { void args; return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } }) })
    vi.stubGlobal('fetch', f)
    await expect(wooConnector('https://tienda.invalid', { consumerKey: 'k', consumerSecret: 's' }).test()).rejects.toBeInstanceOf(ChannelApiError)
    expect(f).toHaveBeenCalledTimes(1)
    expect(f.mock.calls[0][1].redirect).toBe('manual')
  })

  it('Shopify solo acepta el dominio de administración', () => {
    expect(isShopifyAdminUrl('https://mitienda.myshopify.com')).toBe(true)
    expect(isShopifyAdminUrl('https://atacante.com')).toBe(false)
    expect(isShopifyAdminUrl('https://myshopify.com.atacante.com')).toBe(false)
  })
})

describe('Credenciales de la empresa principal', () => {
  it('sin entorno propio, otra empresa factura en simulación y no envía a Siigo ni Alegra', () => {
    const env = { EINVOICE_PROVIDER: 'http', EINVOICE_API_URL: 'https://p.test', EINVOICE_API_TOKEN: 't', ALEGRA_USER: 'u', ALEGRA_TOKEN: 't' }
    expect(currentProvider(env).live).toBe(true)
    expect(currentProvider({}).live).toBe(false)
    expect(connectorFor('alegra', env)!.configured).toBe(true)
    expect(connectorFor('alegra', {})!.configured).toBe(false)
    expect(connectorFor('siigo', {})!.configured).toBe(false)
  })
})

describe('Cliente de una solicitud pública', () => {
  const ana = { id: 'ana', email: 'Ana@correo.test' }
  const sinCorreo = { id: 'mostrador', email: null }
  it('prefiere el correo, y el teléfono solo vincula fichas sin correo', () => {
    expect(matchPublicCustomer([sinCorreo, ana], 'ana@correo.test')).toBe(ana)
    expect(matchPublicCustomer([ana, sinCorreo], 'otro@correo.test')).toBe(sinCorreo)
    expect(matchPublicCustomer([ana], 'atacante@correo.test')).toBeNull()
  })
})

describe.skipIf(!baseUrl)('Rutas (PostgreSQL real)', () => {
  let db: PrismaClient
  const usuario = (x: Partial<CurrentUser>): CurrentUser => ({
    id: 'u-asesor', name: 'Asesor', email: 'a@cs360.test', role: 'ASESOR', employeeCode: 'A01', customerId: null, companyId: 'principal', companyName: 'CS',
    permissions: ['payments.register', 'pqr.manage', 'pqr.view', 'users.manage'], modules: [], isPlatformAdmin: false, ...x,
  })
  const json = (body: unknown, headers: Record<string, string> = {}) => new Request('http://localhost/x', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
  const p = <T extends object>(x: T) => ({ params: Promise.resolve(x) })

  beforeAll(async () => {
    if (/supabase|pooler/i.test(baseUrl!)) throw new Error('TEST_DATABASE_URL debe ser una base local desechable, no Supabase.')
    const url = new URL(baseUrl!)
    const dbName = `${url.pathname.slice(1) || 'cs360'}_seguridad`
    const admin = new PrismaClient({ datasourceUrl: baseUrl })
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`)
    await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`)
    await admin.$disconnect()
    url.pathname = `/${dbName}`
    execSync('npx prisma db push --skip-generate', { env: { ...process.env, DATABASE_URL: url.toString(), DIRECT_URL: url.toString() }, stdio: 'pipe' })
    process.env.DATABASE_URL = url.toString()
    db = new PrismaClient({ datasourceUrl: url.toString() })
    for (const code of ['ADMIN', 'ASESOR']) await db.role.create({ data: { code, name: code } })
    await db.user.create({ data: { id: 'u-asesor', email: 'a@cs360.test', name: 'Asesor', roleCode: 'ASESOR' } })
    await db.user.create({ data: { id: 'u-admin', email: 'admin@cs360.test', name: 'Admin', roleCode: 'ADMIN' } })
    await db.user.create({ data: { id: 'u-admin2', email: 'admin2@cs360.test', name: 'Admin 2', roleCode: 'ADMIN' } })
    const categoryId = (await db.productCategory.create({ data: { name: 'Frenos' } })).id
    await db.product.create({ data: { sku: 'FR-001', name: 'Pastilla', categoryId, price: 100_000, cost: 50_000, taxRate: 19, published: true } })
    await db.customer.create({ data: { id: 'c-victima', code: 'C001', name: 'Víctima Reservada', type: 'TALLER', phone: '3001112233', email: 'victima@correo.test' } })
  }, 120_000)

  afterAll(async () => {
    await db?.$disconnect()
    await (await import('../lib/plataforma/tenancy')).disconnectAll()
  })

  it('con el teléfono de otro cliente no se le cambia el correo', async () => {
    const { POST } = await import('../app/api/publico/solicitudes/route')
    const res = await POST(json({
      nombre: 'Atacante', telefono: '3001112233', correo: 'atacante@correo.test', tipoCliente: 'PARTICULAR', canal: 'WhatsApp', items: [{ sku: 'FR-001', cantidad: 1 }], autorizaDatos: true,
    }))
    expect(res.status, JSON.stringify(await res.clone().json())).toBe(201)
    const v = await db.customer.findUniqueOrThrow({ where: { id: 'c-victima' } })
    expect(v.email).toBe('victima@correo.test')
    expect(await db.customer.count({ where: { email: 'atacante@correo.test' } })).toBe(1)
    expect(JSON.stringify(await res.json())).not.toContain('Reservada')
  })

  it('un asesor no registra pagos en pedidos ajenos y sí en los suyos', async () => {
    const { POST } = await import('../app/api/pedidos/[id]/pagos/route')
    const ajeno = await db.order.create({ data: { number: 'PED-A', date: new Date(), status: 'CONFIRMADO', total: 1000, paymentStatus: 'PENDIENTE', createdById: 'u-admin' } })
    const propio = await db.order.create({ data: { number: 'PED-P', date: new Date(), status: 'CONFIRMADO', total: 1000, paymentStatus: 'PENDIENTE', createdById: 'u-asesor' } })
    sesion.user = usuario({})
    const pago = { amount: 1000, method: 'Efectivo' }
    expect((await POST(json(pago), p({ id: ajeno.id }))).status).toBe(404)
    expect((await POST(json(pago), p({ id: propio.id }))).status).toBe(201)
    expect(await db.payment.count({ where: { orderId: ajeno.id } })).toBe(0)
  })

  it('un asesor no ve ni suprime los datos de un cliente que no es suyo', async () => {
    const h = await db.habeasRequest.create({
      data: { code: 'HD-1', type: 'SUPRESION', status: 'RECIBIDA', channel: 'Formulario web', customerId: 'c-victima', requesterName: 'X', documentType: 'CC', documentNumber: '123456', relation: 'TITULAR', description: 'Suprimir mis datos', receivedAt: new Date(), termStartAt: new Date(), dueAt: new Date(Date.now() + 86_400_000) },
    })
    sesion.user = usuario({})
    const datos = await import('../app/api/habeas/[id]/datos/route')
    const gestion = await import('../app/api/habeas/[id]/route')
    expect((await datos.GET(new Request('http://localhost/x'), p({ id: h.id }))).status).toBe(403)
    expect((await gestion.PATCH(json({ accion: 'verificar', nota: 'Llamada telefónica' }), p({ id: h.id }))).status).toBe(403)
    sesion.user = usuario({ id: 'u-admin', role: 'ADMIN', permissions: ['pqr.manage', 'crm.view_all'] })
    expect((await datos.GET(new Request('http://localhost/x'), p({ id: h.id }))).status).toBe(200)
  })

  it('quien gestiona usuarios sin ser Administrador no crea ni desactiva administradores', async () => {
    const crear = await import('../app/api/usuarios/route')
    const estado = await import('../app/api/usuarios/[id]/route')
    sesion.user = usuario({ role: 'COORDINACION' })
    const clave = ['clave', 'de', 'prueba'].join('-')
    expect((await crear.POST(json({ name: 'Nuevo', email: 'nuevo@cs360.test', roleCode: 'ADMIN', password: clave }))).status).toBe(403)
    expect((await estado.PATCH(json({ active: false }), p({ id: 'u-admin2' }))).status).toBe(403)
  })

  it('la clave de Power BI no abre los datos de otra empresa', async () => {
    process.env.BI_READONLY_TOKEN = 't'.repeat(30)
    const tenancy = await import('../lib/plataforma/tenancy')
    const { GET } = await import('../app/api/indicadores/route')
    const antes = await db.quotation.count()
    // El esquema de esta empresa no existe: si la ruta intentara leerlo, respondería 500.
    const res = await tenancy.runAsCompany({ companyId: 'x', schema: 't_otra_empresa' }, () =>
      GET(new Request('http://localhost/api/indicadores?formato=cotizaciones', { headers: { authorization: `Bearer ${process.env.BI_READONLY_TOKEN}` } })))
    expect(res.status).toBe(200)
    expect(((await res.json()) as unknown[]).length).toBe(antes)
  })

  it('probar muchas cuentas desde una misma IP se bloquea aunque cambie la instancia', async () => {
    const { LOGIN_LIMITS, loginBlocked, recordLoginFailure } = await import('../lib/login-guard')
    const ip = '203.0.113.50'
    for (let i = 0; i < LOGIN_LIMITS.ipMaxFailures; i++) await recordLoginFailure(db, `cuenta${i}@cs360.test`, ip)
    expect(await loginBlocked(db, 'sin-fallos@cs360.test', ip)).not.toBeNull()
    expect(await loginBlocked(db, 'sin-fallos@cs360.test', '203.0.113.51')).toBeNull()
    expect(await db.auditLog.count({ where: { entity: 'LoginIP', entityId: { contains: '203.0' } } })).toBe(0)
  })
})
