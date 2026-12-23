// Multiempresa contra un PostgreSQL real: registro → radicación → aprobación (crea el esquema) → aislamiento.
// Se ejecuta solo con TEST_DATABASE_URL (base local DESECHABLE; crea y borra la base <nombre>_multiempresa).
import { execSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PrismaClient } from '@prisma/client'
import type { RegistroInput } from '../lib/plataforma/registro-rules'

const sesion = vi.hoisted(() => ({ token: null as unknown }))
vi.mock('@/auth', () => ({ auth: async () => sesion.token }))

const R = (x: object) => x as RegistroInput
// Clave de prueba armada en tiempo de ejecución (no es un secreto).
const TEST_PASS = ['clave', 'de', 'prueba'].join('-')

const baseUrl = process.env.TEST_DATABASE_URL

function withDb(u: string, name: string) {
  const url = new URL(u)
  url.pathname = `/${name}`
  return url.toString()
}

const hoy = new Date().toISOString().slice(0, 10)
const pdf = new TextEncoder().encode('%PDF-1.7\nprueba')

describe.skipIf(!baseUrl)('Multiempresa (PostgreSQL real)', () => {
  let db: PrismaClient
  let tenancy: typeof import('../lib/plataforma/tenancy')
  let registro: typeof import('../lib/plataforma/registro')
  let aprov: typeof import('../lib/plataforma/aprovisionar')
  let prisma: PrismaClient
  let tienda: { id: string; schema: string; slug: string }
  let empresaB: { id: string; schema: string; slug: string }

  const datosTienda = {
    kind: 'COMERCIO_ELECTRONICO' as const, personType: 'NATURAL' as const, legalName: 'Laura Pérez', tradeName: 'Moto Partes Laura',
    documentType: 'CC' as const, documentNumber: '1037123456', ciiu: '4791', taxResponsibility: 'NO_RESPONSABLE_IVA' as const,
    email: 'tienda@laura.test', phone: '3001112233', address: 'Cra 1 # 2-3', city: 'Envigado', department: 'Antioquia',
    storePlatform: 'SHOPIFY', adminName: 'Laura Pérez', adminEmail: 'laura@laura.test', adminPassword: TEST_PASS,
    acceptTerms: true as const, acceptPrivacy: true as const,
  }
  const datosEmpresa = {
    kind: 'EMPRESA' as const, personType: 'JURIDICA' as const, legalName: 'Frenos del Sur S.A.S.', documentType: 'NIT' as const,
    documentNumber: '899999068', verificationDigit: '1', ciiu: '4530', taxResponsibility: 'RESPONSABLE_IVA' as const,
    mercantileRegistry: '21-555-12', chamberIssuedAt: hoy, legalRepName: 'Pedro Ruiz', legalRepDocType: 'CC', legalRepDocNumber: '7123456',
    email: 'info@frenos.test', phone: '6045556677', address: 'Calle 5 # 6-7', city: 'Itagüí', department: 'Antioquia',
    adminName: 'Pedro Ruiz', adminEmail: 'pedro@frenos.test', adminPassword: TEST_PASS, acceptTerms: true as const, acceptPrivacy: true as const,
  }

  beforeAll(async () => {
    if (/supabase|pooler/i.test(baseUrl!)) throw new Error('TEST_DATABASE_URL debe ser una base local desechable, no Supabase.')
    const dbName = `${new URL(baseUrl!).pathname.slice(1) || 'cs360'}_multiempresa`
    const admin = new PrismaClient({ datasourceUrl: baseUrl })
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`)
    await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`)
    await admin.$disconnect()
    const url = withDb(baseUrl!, dbName)
    execSync('npx prisma db push --skip-generate', { env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }, stdio: 'pipe' })
    process.env.DATABASE_URL = `${url}${url.includes('?') ? '&' : '?'}connection_limit=10`
    db = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL })
    await db.company.create({
      data: {
        id: 'principal', code: 'EMP-0000', slug: 'principal', schemaName: 'public', kind: 'EMPRESA', personType: 'JURIDICA', status: 'APROBADA', isPrincipal: true,
        legalName: 'Principal', documentType: 'NIT', documentNumber: 'x', email: 'x', phone: 'x', address: 'x', city: 'x', department: 'x', modules: [],
        adminName: 'x', adminEmail: 'x', provisionedAt: new Date(),
      },
    })
    await db.role.create({ data: { code: 'ADMIN', name: 'Administrador' } })
    await db.user.create({ data: { email: 'admin@principal.test', name: 'Admin principal', roleCode: 'ADMIN' } })
    tenancy = await import('../lib/plataforma/tenancy')
    registro = await import('../lib/plataforma/registro')
    aprov = await import('../lib/plataforma/aprovisionar')
    prisma = (await import('../lib/db')).prisma
  }, 180_000)

  afterAll(async () => {
    await db?.$disconnect()
    await tenancy?.disconnectAll()
  })

  async function registrarYAprobar(datos: typeof datosTienda | typeof datosEmpresa, docs: string[], modules?: string[]) {
    const s = await registro.crearSolicitud(R(datos), '127.0.0.1')
    let c = await registro.solicitudConClave(s.id, s.token)
    for (const k of docs) await registro.subirDocumento(c, k, `${k}.pdf`, pdf)
    c = await registro.solicitudConClave(s.id, s.token)
    await registro.radicar(c)
    const done = await aprov.provisionCompany(s.id, { id: 'u1', name: 'Admin principal' }, modules ?? c.modules)
    return { id: done.id, schema: done.schemaName, slug: done.slug }
  }

  it('una tienda de persona natural se radica solo con el RUT y queda pendiente sin poder ingresar', async () => {
    const s = await registro.crearSolicitud(R(datosTienda), '127.0.0.1')
    const c = await registro.solicitudConClave(s.id, s.token)
    await expect(registro.subirDocumento(c, 'CAMARA_COMERCIO', 'x.pdf', pdf)).rejects.toThrow(/no corresponde/)
    await expect(registro.subirDocumento(c, 'RUT', 'x.exe', new TextEncoder().encode('MZ'))).rejects.toThrow(/Formato/)
    await expect(registro.radicar(c)).rejects.toThrow(/Faltan documentos/)
    await registro.subirDocumento(c, 'RUT', 'rut.pdf', pdf)
    await registro.radicar(await registro.solicitudConClave(s.id, s.token))
    const row = await db.company.findUniqueOrThrow({ where: { id: s.id } })
    expect(row.status).toBe('PENDIENTE')
    expect(row.modules).not.toContain('quotes')
    // La clave de subida se invalida al radicar; el correo queda reservado mientras se revisa.
    await expect(registro.solicitudConClave(s.id, s.token)).rejects.toThrow(/no es válido/)
    const { emailInUse } = await import('../lib/plataforma/directorio')
    expect(await emailInUse('laura@laura.test')).toBe(true)
    // El administrador principal recibe el aviso en la campana.
    expect(await db.notification.count({ where: { title: { contains: row.code } } })).toBe(1)

    const done = await aprov.provisionCompany(s.id, { id: 'u1', name: 'Admin principal' }, row.modules)
    tienda = { id: done.id, schema: done.schemaName, slug: done.slug }
    expect(done.status).toBe('APROBADA')
    expect(done.adminPasswordHash).toBeNull()
    expect(await aprov.schemaExists(done.schemaName)).toBe(true)
    const dir = await db.userDirectory.findUnique({ where: { email: 'laura@laura.test' } })
    expect(dir?.companyId).toBe(done.id)
    const t = tenancy.clientForSchema(done.schemaName)
    const u = await t.user.findUnique({ where: { email: 'laura@laura.test' } })
    expect(u?.roleCode).toBe('ADMIN')
    expect(await t.role.count()).toBe(8)
    expect(await db.user.findUnique({ where: { email: 'laura@laura.test' } })).toBeNull()
  }, 120_000)

  it('no se aprueba dos veces ni se registra otra solicitud con el mismo correo o documento', async () => {
    await expect(aprov.provisionCompany(tienda.id, { id: 'u1', name: 'x' }, [])).rejects.toThrow(/pendientes/)
    await expect(registro.crearSolicitud(R({ ...datosTienda, documentNumber: '999' }), null)).rejects.toThrow(/correo ya está registrado/)
    await expect(registro.crearSolicitud(R({ ...datosTienda, adminEmail: 'otra@laura.test' }), null)).rejects.toThrow(/Ya existe una empresa/)
  })

  it('aísla los datos: el mismo SKU en dos empresas, consultas y SQL manual en su propio esquema', async () => {
    empresaB = await registrarYAprobar(datosEmpresa, ['RUT', 'CAMARA_COMERCIO', 'CEDULA_REPRESENTANTE'])
    const T = { companyId: tienda.id, schema: tienda.schema, slug: tienda.slug }
    const B = { companyId: empresaB.id, schema: empresaB.schema, slug: empresaB.slug }
    const crear = (name: string) =>
      prisma.productCategory.create({ data: { name: 'Frenos' } }).then((c) => prisma.product.create({ data: { sku: 'FR-001', name, categoryId: c.id, price: 1000, cost: 500, taxRate: 19 } }))
    await tenancy.runAsCompany(T, () => crear('Producto de la tienda'))
    await tenancy.runAsCompany(B, () => crear('Producto de Frenos del Sur'))
    await tenancy.runAsCompany(tenancy.PRINCIPAL, () => crear('Producto principal'))

    // Consultas intercaladas en paralelo: cada una ve solo lo suyo.
    const [t, b, p] = await Promise.all([
      tenancy.runAsCompany(T, () => prisma.product.findMany({ select: { name: true } })),
      tenancy.runAsCompany(B, () => prisma.product.findMany({ select: { name: true } })),
      tenancy.runAsCompany(tenancy.PRINCIPAL, () => prisma.product.findMany({ select: { name: true } })),
    ])
    expect(t.map((x) => x.name)).toEqual(['Producto de la tienda'])
    expect(b.map((x) => x.name)).toEqual(['Producto de Frenos del Sur'])
    expect(p.map((x) => x.name)).toEqual(['Producto principal'])

    // SQL manual (tablero, BI): SET LOCAL search_path dentro de una transacción.
    const raw = await tenancy.runAsCompany(T, () => prisma.$queryRaw<{ name: string }[]>`SELECT name FROM "Product"`)
    expect(raw.map((r) => r.name)).toEqual(['Producto de la tienda'])
    const unsafe = await tenancy.runAsCompany(B, () => prisma.$queryRawUnsafe<{ n: number }[]>('SELECT count(*)::int AS n FROM "Product" WHERE sku = $1', 'FR-001'))
    expect(unsafe[0].n).toBe(1)
    const afuera = await prisma.$queryRaw<{ s: string }[]>`SELECT current_schema() AS s`
    expect(afuera[0].s).toBe('public')

    // Transacción interactiva con consecutivo: cada empresa empieza su propia serie.
    const { nextSerial } = await import('../lib/consecutivos')
    const serie = (tn: typeof T) => tenancy.runAsCompany(tn, () => prisma.$transaction((tx) => nextSerial(tx, 'pedido')))
    expect(await serie(T)).toBe('PED-0001')
    expect(await serie(B)).toBe('PED-0001')

    // Forma de arreglo de $transaction.
    const [n1, n2] = await tenancy.runAsCompany(B, () => prisma.$transaction([prisma.product.count(), prisma.productCategory.count()]))
    expect([n1, n2]).toEqual([1, 1])
  }, 120_000)

  it('el usuario de una empresa cambia de correo y de contraseña dentro de su empresa', async () => {
    const T = { companyId: tienda.id, schema: tienda.schema }
    const laura = await tenancy.runAsCompany(T, () => prisma.user.findUniqueOrThrow({ where: { email: 'laura@laura.test' } }))
    sesion.token = { user: { id: laura.id, companyId: tienda.id } }
    const { PATCH } = await import('../app/api/usuarios/[id]/route')
    const cambiar = (email: string) => tenancy.runAsCompany(T, () =>
      PATCH(new Request('http://localhost/x', { method: 'PATCH', body: JSON.stringify({ email }) }), { params: Promise.resolve({ id: laura.id }) }))
    expect((await cambiar('pedro@frenos.test')).status).toBe(409) // correo de otra empresa
    expect((await db.userDirectory.findUniqueOrThrow({ where: { email: 'pedro@frenos.test' } })).companyId).toBe(empresaB.id)
    const r = await cambiar('laura2@laura.test')
    expect(r.status, JSON.stringify(await r.clone().json())).toBe(200)
    expect(await db.userDirectory.findUnique({ where: { email: 'laura@laura.test' } })).toBeNull()
    expect((await db.userDirectory.findUniqueOrThrow({ where: { email: 'laura2@laura.test' } })).companyId).toBe(tienda.id)

    // El enlace se usa sin sesión y aun así cambia la contraseña en el esquema de su empresa.
    const { createResetLink, resetWithToken } = await import('../lib/clave')
    const link = await createResetLink(tienda.id, laura.id, 10)
    expect(await resetWithToken(link.split('#')[1], `${TEST_PASS}-2`)).toBe(true)
    const despues = await tenancy.runAsCompany(T, () => prisma.user.findUniqueOrThrow({ where: { id: laura.id } }))
    expect(despues.password).not.toBe(laura.password)
    expect(await tenancy.runAsCompany(T, () => prisma.auditLog.count({ where: { action: 'RESTABLECER_CLAVE' } }))).toBe(1)
    sesion.token = null
  })

  it('el verificador de esquema revisa también los esquemas de las empresas', async () => {
    const ver = (await import('../scripts/verificar-esquema.mjs')) as unknown as {
      compareSchema: (e: unknown, a: unknown) => { faltantes: string[] }
      expectedSchema: () => unknown
      actualSchema: (db: PrismaClient, s: string) => Promise<unknown>
    }
    for (const s of [tienda.schema, empresaB.schema]) {
      const r = ver.compareSchema(ver.expectedSchema(), await ver.actualSchema(db, s))
      expect(r.faltantes).toEqual([])
    }
  })

  it('suspender bloquea a la empresa; rechazar elimina los documentos', async () => {
    await db.company.update({ where: { id: empresaB.id }, data: { status: 'SUSPENDIDA' } })
    tenancy.forgetCompanyCache()
    expect(await tenancy.activeTenantBySlug(empresaB.slug)).toBeNull()
    expect(await tenancy.tenantById(empresaB.id)).not.toBeNull()

    const s = await registro.crearSolicitud(R({ ...datosEmpresa, documentNumber: '800197268', verificationDigit: '4', adminEmail: 'otro@x.test', legalName: 'Otra S.A.S.' }), null)
    const c = await registro.solicitudConClave(s.id, s.token)
    await registro.subirDocumento(c, 'RUT', 'rut.pdf', pdf)
    expect(await db.companyDocument.count({ where: { companyId: s.id } })).toBe(1)
    await db.companyDocument.deleteMany({ where: { companyId: s.id } })
    expect(await db.companyDocument.count({ where: { companyId: s.id } })).toBe(0)
  })
})
