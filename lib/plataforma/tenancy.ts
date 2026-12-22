// Multiempresa: cada empresa tiene su propio esquema de PostgreSQL con todas las tablas del negocio.
//
// - La empresa principal (CarSystem360) y las tablas de la plataforma viven en `public`.
// - Cada empresa aprobada vive en `t_<slug>` (ver lib/plataforma/aprovisionar.ts).
// - `prisma` (lib/db.ts) es un despachador: en cada consulta resuelve la empresa de la petición y usa
//   el cliente de Prisma de ese esquema. Prisma califica cada tabla con el esquema ("t_x"."Order"),
//   así que una consulta nunca puede leer datos de otra empresa por olvidar un filtro.
// - Las consultas SQL manuales ($queryRaw…) no se califican solas: para las empresas se ejecutan dentro
//   de una transacción con `SET LOCAL search_path`, que funciona también con el pooler de Supabase.
//
// Cómo se decide la empresa de la petición (en este orden):
//   1. runAsCompany(...) explícito (tareas programadas, webhooks, aprovisionamiento, pruebas).
//   2. La sesión: el token firmado lleva companyId desde el inicio de sesión.
//   3. Visitante sin sesión: la cabecera x-cs360-empresa que pone proxy.ts para /e/<slug>/… .
//   4. Si no hay nada de lo anterior: la empresa principal.
import { AsyncLocalStorage } from 'node:async_hooks'
import { PrismaClient } from '@prisma/client'

export const PRINCIPAL_ID = 'principal'
export const PRINCIPAL_SCHEMA = 'public'
export const TENANT_HEADER = 'x-cs360-empresa'
const SCHEMA_RE = /^t_[a-z0-9_]{2,40}$/

export interface Tenant {
  companyId: string
  schema: string
  slug?: string
}

export const PRINCIPAL: Tenant = { companyId: PRINCIPAL_ID, schema: PRINCIPAL_SCHEMA, slug: 'principal' }

const g = globalThis as unknown as {
  __cs360Base?: PrismaClient
  __cs360Clients?: Map<string, PrismaClient>
  __cs360Als?: AsyncLocalStorage<Tenant>
  __cs360Companies?: Map<string, { t: Tenant | null; at: number }>
}

// Conexiones simultáneas por cliente de Prisma. En Vercel la URL del pooler trae connection_limit=1, que obliga a
// cada página a ejecutar sus consultas en fila aunque el código las lance en paralelo (Promise.all): con
// 10-20 consultas por página, la latencia se suma. Con 5, una instancia atiende las consultas de una página a la
// vez y varias peticiones concurrentes sin hacer cola. El pooler de transacciones de Supabase multiplexa estas
// conexiones; DB_POOL_SIZE permite ajustarlo (1 vuelve al comportamiento anterior).
const POOL_SIZE = (() => {
  const n = Number(process.env.DB_POOL_SIZE ?? 5)
  return Number.isInteger(n) && n >= 1 && n <= 20 ? n : 5
})()

/** URL con el tamaño de pool de la aplicación (respeta un connection_limit mayor ya presente en la URL). */
export function withPoolSize(url: string, size = POOL_SIZE): string {
  try {
    const u = new URL(url)
    const current = Number(u.searchParams.get('connection_limit') ?? 0)
    if (process.env.DB_POOL_SIZE || !current || current < size) u.searchParams.set('connection_limit', String(size))
    return u.toString()
  } catch {
    return url
  }
}

function baseClient(): PrismaClient {
  const url = process.env.DATABASE_URL
  return url ? new PrismaClient({ datasourceUrl: withPoolSize(url) }) : new PrismaClient()
}

/** Cliente sin despachador: esquema `public` (empresa principal y tablas de la plataforma). */
export const basePrisma: PrismaClient = g.__cs360Base ?? baseClient()
g.__cs360Base = basePrisma

const clients: Map<string, PrismaClient> = g.__cs360Clients ?? new Map()
g.__cs360Clients = clients
const als: AsyncLocalStorage<Tenant> = g.__cs360Als ?? new AsyncLocalStorage<Tenant>()
g.__cs360Als = als

export function isTenantSchema(schema: string): boolean {
  return SCHEMA_RE.test(schema)
}

export function withSchemaParam(url: string, schema: string): string {
  const u = new URL(url)
  u.searchParams.set('schema', schema)
  return u.toString()
}

/** Cliente de Prisma del esquema indicado (uno por esquema y por instancia). */
export function clientForSchema(schema: string): PrismaClient {
  if (schema === PRINCIPAL_SCHEMA) return basePrisma
  if (!isTenantSchema(schema)) throw new Error(`Esquema de empresa no válido: ${schema}`)
  let c = clients.get(schema)
  if (!c) {
    const url = process.env.DATABASE_URL
    if (!url) throw new Error('Falta DATABASE_URL.')
    c = new PrismaClient({ datasourceUrl: withPoolSize(withSchemaParam(url, schema)) })
    clients.set(schema, c)
  }
  return c
}

/** Ejecuta fn con la empresa indicada (tareas programadas, webhooks, pruebas). */
export function runAsCompany<T>(tenant: Tenant, fn: () => T): T {
  return als.run(tenant, fn)
}

export function explicitTenant(): Tenant | undefined {
  return als.getStore()
}

// ───────────── Búsqueda de empresas (con caché corta: el estado puede cambiar) ─────────────
const companyCache: Map<string, { t: Tenant | null; at: number }> = g.__cs360Companies ?? new Map()
g.__cs360Companies = companyCache
const CACHE_MS = 30_000

export function forgetCompanyCache(): void {
  companyCache.clear()
}

async function lookup(key: string, where: { id: string } | { slug: string }, onlyActive: boolean): Promise<Tenant | null> {
  const ck = `${onlyActive ? 'a' : 'x'}:${key}`
  const hit = companyCache.get(ck)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.t
  const c = await basePrisma.company.findUnique({ where: where as never, select: { id: true, schemaName: true, slug: true, status: true, provisionedAt: true, isPrincipal: true } })
  let t: Tenant | null = null
  if (c && (c.isPrincipal || c.provisionedAt) && (!onlyActive || c.status === 'APROBADA')) t = { companyId: c.id, schema: c.schemaName, slug: c.slug }
  companyCache.set(ck, { t, at: Date.now() })
  return t
}

/** Empresa por id (cualquier estado, si ya tiene esquema). La principal no necesita fila. */
export async function tenantById(companyId: string): Promise<Tenant | null> {
  if (companyId === PRINCIPAL_ID) return PRINCIPAL
  return lookup(`id:${companyId}`, { id: companyId }, false)
}

/** Empresa activa por slug, para las páginas públicas /e/<slug>/… */
export async function activeTenantBySlug(slug: string): Promise<Tenant | null> {
  if (!/^[a-z0-9-]{2,40}$/.test(slug)) return null
  return lookup(`slug:${slug}`, { slug }, true)
}

// ───────────── Empresa de la petición en curso ─────────────
type RequestScope = { headers: Headers | { get(name: string): string | null } }
const perRequest = new WeakMap<object, Promise<Tenant>>()

async function requestScope(): Promise<RequestScope | null> {
  try {
    const { headers } = await import('next/headers')
    return { headers: await headers() }
  } catch {
    return null // fuera de una petición (scripts, pruebas)
  }
}

async function resolveFromRequest(scope: RequestScope): Promise<Tenant> {
  const { auth } = await import('@/auth')
  const session = await auth().catch(() => null)
  const user = session?.user as { id?: string; companyId?: string } | undefined
  if (user?.id) {
    // Sesiones iniciadas antes de la multiempresa no traen companyId: todas eran de la principal.
    const t = await tenantById(user.companyId || PRINCIPAL_ID)
    if (!t) throw new TenantUnavailableError()
    return t
  }
  const slug = scope.headers.get(TENANT_HEADER)
  if (slug) {
    // Empresa desconocida, sin aprobar o suspendida: el visitante ve la principal (sin datos de la otra).
    const t = await activeTenantBySlug(slug)
    if (t) return t
  }
  return PRINCIPAL
}

export class TenantUnavailableError extends Error {
  constructor() {
    super('La empresa no está disponible.')
  }
}

export async function currentTenant(): Promise<Tenant> {
  const explicit = als.getStore()
  if (explicit) return explicit
  const scope = await requestScope()
  if (!scope) return PRINCIPAL
  const key = scope.headers as object
  let p = perRequest.get(key)
  if (!p) {
    p = resolveFromRequest(scope)
    perRequest.set(key, p)
  }
  return p
}

/**
 * Variables de entorno de las integraciones con cuenta propia (proveedor DIAN, Siigo, Alegra, correo interno).
 * Esas cuentas son de la empresa principal: las demás empresas reciben un entorno vacío, así ninguna factura,
 * contabiliza ni envía datos con las credenciales de otra.
 */
export type IntegrationEnv = Record<string, string | undefined>
export async function integrationEnv(): Promise<IntegrationEnv> {
  return (await currentTenant()).companyId === PRINCIPAL_ID ? process.env : {}
}

// ───────────── Despachador (lo exporta lib/db.ts como `prisma`) ─────────────
const RAW = new Set(['$queryRaw', '$executeRaw', '$queryRawUnsafe', '$executeRawUnsafe'])
const LAZY = Symbol('cs360.lazy')

type Exec = (client: PrismaClient, schema: string) => Promise<unknown>

/** Promesa perezosa: no consulta hasta que se espera (como las de Prisma), y sirve en $transaction([...]). */
function lazy(exec: Exec, model?: string, method?: string, args?: unknown[]) {
  let p: Promise<unknown> | null = null
  // La empresa se fija al CREAR la operación (como hace Prisma), no al esperarla: así
  // runAsCompany(t, () => prisma.x.findMany()) funciona aunque el await ocurra fuera del contexto.
  const captured = als.getStore()
  const tenant = () => (captured ? Promise.resolve(captured) : currentTenant())
  const run = () => (p ??= tenant().then((t) => exec(clientForSchema(t.schema), t.schema)))
  return {
    [LAZY]: { model, method, args },
    then: (a?: (v: unknown) => unknown, b?: (e: unknown) => unknown) => run().then(a, b),
    catch: (b?: (e: unknown) => unknown) => run().catch(b),
    finally: (f?: () => void) => run().finally(f),
    [Symbol.toStringTag]: 'PrismaPromise',
  }
}

function setPath(schema: string): string {
  return `SET LOCAL search_path TO "${schema}"`
}

function rawCall(method: string, args: unknown[]) {
  return lazy(async (client, schema) => {
    const fn = (c: unknown) => (c as Record<string, (...a: unknown[]) => Promise<unknown>>)[method](...args)
    if (schema === PRINCIPAL_SCHEMA) return fn(client)
    return client.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(setPath(schema))
      return fn(tx)
    })
  })
}

function modelProxy(model: string) {
  return new Proxy(
    {},
    {
      get(_t, method: string | symbol) {
        if (typeof method !== 'string') return undefined
        if (method === 'fields') return (basePrisma as unknown as Record<string, Record<string, unknown>>)[model]?.fields
        return (...args: unknown[]) =>
          lazy(
            (client) => (client as unknown as Record<string, Record<string, (...a: unknown[]) => Promise<unknown>>>)[model][method](...args),
            model,
            method,
            args,
          )
      },
    },
  )
}

async function transaction(arg: unknown, opts?: unknown): Promise<unknown> {
  const t = await currentTenant()
  const client = clientForSchema(t.schema)
  if (Array.isArray(arg)) {
    // Forma de arreglo: se vuelven a crear las operaciones con el cliente de la empresa.
    const ops = arg.map((op) => {
      const meta = (op as Record<symbol, { model?: string; method?: string; args?: unknown[] }>)?.[LAZY]
      if (!meta) return op
      if (!meta.model) throw new Error('Use $transaction(async (tx) => …) para combinar SQL manual con otras operaciones.')
      return (client as unknown as Record<string, Record<string, (...a: unknown[]) => unknown>>)[meta.model][meta.method!](...(meta.args ?? []))
    })
    return client.$transaction(ops as never, opts as never)
  }
  if (typeof arg !== 'function') throw new Error('$transaction espera una función o un arreglo.')
  const fn = arg as (tx: unknown) => Promise<unknown>
  if (t.schema === PRINCIPAL_SCHEMA) return client.$transaction(fn as never, opts as never)
  return client.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(setPath(t.schema))
    return fn(tx)
  }, opts as never)
}

export function createDispatcher(): PrismaClient {
  return new Proxy(basePrisma, {
    get(target, prop: string | symbol, receiver) {
      if (typeof prop !== 'string') return Reflect.get(target, prop, receiver)
      if (prop === '$transaction') return transaction
      if (RAW.has(prop)) return (...args: unknown[]) => rawCall(prop, args)
      if (prop.startsWith('$') || prop.startsWith('_')) return Reflect.get(target, prop, receiver)
      const value = Reflect.get(target, prop, receiver)
      if (value && typeof value === 'object' && 'findMany' in (value as object)) return modelProxy(prop)
      return value
    },
  }) as PrismaClient
}

/** Cierra las conexiones de todos los clientes (pruebas y scripts). */
export async function disconnectAll(): Promise<void> {
  await Promise.all([...clients.values()].map((c) => c.$disconnect().catch(() => {})))
  clients.clear()
  await basePrisma.$disconnect().catch(() => {})
}
