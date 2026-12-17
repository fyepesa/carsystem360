// Verificador de migraciones pendientes (scripts/verificar-esquema.mjs): debe pasar con una base al día y
// detectar tablas, columnas, valores de enum e índices únicos que el código necesita y la base no tiene.
// Usa una base DESECHABLE propia derivada de TEST_DATABASE_URL (nunca Supabase).
import { execSync } from 'node:child_process'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PrismaClient } from '@prisma/client'
import { actualSchema, compareSchema, expectedSchema } from '../scripts/verificar-esquema.mjs'

const baseUrl = process.env.TEST_DATABASE_URL
const dbName = 'cs360_test_esquema'
const withDb = (u: string, name: string) => {
  const url = new URL(u)
  url.pathname = `/${name}`
  return url.toString()
}

describe.skipIf(!baseUrl)('Verificación de esquema (migraciones pendientes)', () => {
  let db: PrismaClient
  let url: string
  const check = async () => compareSchema(expectedSchema(), await actualSchema(db)) as { faltantes: string[]; avisos: string[] }
  const cli = () => {
    try {
      execSync('node scripts/verificar-esquema.mjs --forzar', { env: { ...process.env, DIRECT_URL: url, DATABASE_URL: url }, stdio: 'pipe' })
      return 0
    } catch (e) {
      return (e as { status: number }).status
    }
  }

  beforeAll(async () => {
    if (/supabase|pooler/i.test(baseUrl!)) throw new Error('TEST_DATABASE_URL debe ser una base local desechable, no Supabase.')
    const admin = new PrismaClient({ datasourceUrl: baseUrl })
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`)
    await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`)
    await admin.$disconnect()
    url = withDb(baseUrl!, dbName)
    execSync('npx prisma db push --skip-generate', { env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url }, stdio: 'pipe' })
    db = new PrismaClient({ datasourceUrl: url })
  }, 120_000)

  afterAll(async () => {
    await db?.$disconnect()
  })

  it('una base creada desde schema.prisma está al día (salida 0)', async () => {
    const r = await check()
    expect(r.faltantes).toEqual([])
    expect(cli()).toBe(0)
  })

  it('detecta tabla, columna, valor de enum e índice único faltantes (salida 1)', async () => {
    await db.$executeRawUnsafe('ALTER TABLE "OrderItem" DROP COLUMN "unitCost"')
    await db.$executeRawUnsafe('DROP TABLE "WarehouseStock"')
    await db.$executeRawUnsafe('ALTER TABLE "Product" DROP CONSTRAINT IF EXISTS "Product_sku_key"')
    await db.$executeRawUnsafe('DROP INDEX IF EXISTS "Product_sku_key"')
    // Quitar un valor de enum: se recrea el tipo sin el último valor.
    const [en] = await db.$queryRaw<{ type: string; col: string; tbl: string; last: string }[]>`
      SELECT t.typname AS type, c.column_name AS col, c.table_name AS tbl,
             (SELECT e.enumlabel FROM pg_enum e WHERE e.enumtypid = t.oid ORDER BY e.enumsortorder DESC LIMIT 1) AS last
      FROM pg_type t JOIN information_schema.columns c ON c.udt_name = t.typname
      WHERE t.typtype = 'e' AND c.table_schema = current_schema() AND c.column_default IS NULL
      LIMIT 1`
    const keep = await db.$queryRawUnsafe<{ v: string }[]>(`SELECT enumlabel AS v FROM pg_enum WHERE enumtypid = '"${en.type}"'::regtype AND enumlabel <> $1 ORDER BY enumsortorder`, en.last)
    await db.$executeRawUnsafe(`ALTER TYPE "${en.type}" RENAME TO "${en.type}_old"`)
    await db.$executeRawUnsafe(`CREATE TYPE "${en.type}" AS ENUM (${keep.map((k) => `'${k.v}'`).join(', ')})`)
    await db.$executeRawUnsafe(`UPDATE "${en.tbl}" SET "${en.col}" = NULL WHERE "${en.col}"::text = '${en.last}'`).catch(() => undefined)
    await db.$executeRawUnsafe(`ALTER TABLE "${en.tbl}" ALTER COLUMN "${en.col}" TYPE "${en.type}" USING "${en.col}"::text::"${en.type}"`)
    await db.$executeRawUnsafe(`DROP TYPE "${en.type}_old" CASCADE`)

    const r = await check()
    const all = r.faltantes.join('\n')
    expect(all).toContain('Falta la tabla "WarehouseStock"')
    expect(all).toContain('Falta la columna "OrderItem"."unitCost"')
    expect(all).toContain(`Al enum "${en.type}" le faltan valores: ${en.last}`)
    expect(all).toContain('Falta el índice único de "Product" (sku)')
    expect(cli()).toBe(1)
  })

  it('una columna nueva NOT NULL sin valor por defecto que el código no conoce bloquea; una opcional solo avisa', async () => {
    await db.$executeRawUnsafe('ALTER TABLE "Supplier" ADD COLUMN "extraOpcional" text')
    let r = await check()
    expect(r.avisos.join('\n')).toContain('"Supplier"."extraOpcional"')
    expect(r.faltantes.join('\n')).not.toContain('extraOpcional')
    await db.$executeRawUnsafe('ALTER TABLE "Supplier" ADD COLUMN "extraObligatoria" text NOT NULL')
    r = await check()
    expect(r.faltantes.join('\n')).toContain('"Supplier"."extraObligatoria"')
  })

  it('sin conexión no bloquea por defecto, y sí con ESQUEMA_ESTRICTO=1', () => {
    const run = (extra: Record<string, string>) => {
      try {
        execSync('node scripts/verificar-esquema.mjs --forzar', { env: { ...process.env, DIRECT_URL: 'postgresql://x@127.0.0.1:1/x', ...extra }, stdio: 'pipe' })
        return 0
      } catch (e) {
        return (e as { status: number }).status
      }
    }
    expect(run({})).toBe(0)
    expect(run({ ESQUEMA_ESTRICTO: '1' })).toBe(3)
  }, 60_000)
})
