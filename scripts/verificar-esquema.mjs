#!/usr/bin/env node
// Verifica que la base de datos tenga todo lo que el código necesita (prisma/schema.prisma), en SOLO LECTURA.
// Detecta migraciones pendientes: tablas, columnas, valores de enum e índices únicos que el código usa y la
// base aún no tiene, y columnas que el código deja en blanco pero la base exige (NOT NULL).
// Lo que sobra en la base (tablas o columnas viejas, políticas RLS, índices extra) solo se informa.
//
// Uso:
//   node scripts/verificar-esquema.mjs              → revisa DIRECT_URL (o DATABASE_URL)
//   node scripts/verificar-esquema.mjs --json       → salida JSON (la usan las pruebas)
// Salida: 0 = esquema al día · 1 = faltan cambios en la base · 3 = no se pudo conectar.
//
// En Vercel corre antes de `next build` (ver package.json → build): si falta una migración, el despliegue
// falla y producción sigue con la versión anterior. Fuera de Vercel solo corre si VERIFICAR_ESQUEMA=1.
// Variables: OMITIR_VERIFICACION_ESQUEMA=1 lo salta (emergencias); ESQUEMA_ESTRICTO=1 hace fallar también
// cuando no hay conexión (por defecto, sin conexión se advierte y se continúa para no bloquear por la red).
import pkg from '@prisma/client'

const { Prisma, PrismaClient } = pkg
const asJson = process.argv.includes('--json')
const forced = process.argv.includes('--forzar')

/** Lo que el código espera de la base, a partir del DMMF que genera Prisma. */
export function expectedSchema(datamodel = Prisma.dmmf.datamodel) {
  const enumDb = new Map(datamodel.enums.map((e) => [e.name, e.dbName ?? e.name]))
  const tables = []
  const uniques = []
  for (const m of datamodel.models) {
    const table = m.dbName ?? m.name
    const colOf = new Map()
    const columns = []
    for (const f of m.fields) {
      if (f.kind === 'object') continue
      const column = f.dbName ?? f.name
      colOf.set(f.name, column)
      columns.push({ column, nullable: !f.isRequired, enumType: f.kind === 'enum' ? enumDb.get(f.type) : null })
      if (f.isUnique) uniques.push({ table, columns: [column] })
    }
    for (const u of m.uniqueFields ?? []) uniques.push({ table, columns: u.map((n) => colOf.get(n) ?? n) })
    tables.push({ table, columns })
  }
  const enums = datamodel.enums.map((e) => ({ type: e.dbName ?? e.name, values: e.values.map((v) => v.dbName ?? v.name) }))
  return { tables, enums, uniques }
}

/** Lee el esquema real (por defecto el actual, `public`) con consultas de catálogo. Nada se escribe. */
export async function actualSchema(db, schema = null) {
  const cols = await db.$queryRaw`
    SELECT table_name AS t, column_name AS c, is_nullable = 'YES' AS n, column_default IS NOT NULL AS d
    FROM information_schema.columns WHERE table_schema = COALESCE(${schema}::text, current_schema())`
  const enums = await db.$queryRaw`
    SELECT t.typname AS type, e.enumlabel AS value
    FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid JOIN pg_namespace ns ON ns.oid = t.typnamespace
    WHERE ns.nspname = COALESCE(${schema}::text, current_schema())`
  const uniq = await db.$queryRaw`
    SELECT c.relname AS t, array_agg(a.attname::text ORDER BY a.attname) AS cols
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indrelid JOIN pg_namespace ns ON ns.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY(i.indkey)
    WHERE ns.nspname = COALESCE(${schema}::text, current_schema()) AND (i.indisunique OR i.indisprimary) AND i.indpred IS NULL
    GROUP BY i.indexrelid, c.relname`
  return { cols, enums, uniq }
}

/** Compara y devuelve { faltantes, avisos } en lenguaje claro. */
export function compareSchema(expected, actual) {
  const faltantes = []
  const avisos = []
  const byTable = new Map()
  for (const r of actual.cols) {
    if (!byTable.has(r.t)) byTable.set(r.t, new Map())
    byTable.get(r.t).set(r.c, { nullable: r.n, hasDefault: r.d })
  }
  const known = new Set()
  for (const t of expected.tables) {
    known.add(t.table)
    const cols = byTable.get(t.table)
    if (!cols) {
      faltantes.push(`Falta la tabla "${t.table}".`)
      continue
    }
    for (const c of t.columns) {
      const real = cols.get(c.column)
      if (!real) faltantes.push(`Falta la columna "${t.table}"."${c.column}".`)
      else if (c.nullable && !real.nullable && !real.hasDefault)
        faltantes.push(`"${t.table}"."${c.column}" es opcional en el código pero NOT NULL sin valor por defecto en la base.`)
    }
    const expectedCols = new Set(t.columns.map((c) => c.column))
    for (const [name, info] of cols) {
      if (expectedCols.has(name)) continue
      if (!info.nullable && !info.hasDefault) faltantes.push(`"${t.table}"."${name}" existe en la base como NOT NULL sin valor por defecto y el código no la llena.`)
      else avisos.push(`Columna "${t.table}"."${name}" existe en la base pero no en el código.`)
    }
  }
  for (const t of byTable.keys()) if (!known.has(t) && !t.startsWith('_prisma')) avisos.push(`Tabla "${t}" existe en la base pero no en el código.`)

  const enumVals = new Map()
  for (const r of actual.enums) {
    if (!enumVals.has(r.type)) enumVals.set(r.type, new Set())
    enumVals.get(r.type).add(r.value)
  }
  for (const e of expected.enums) {
    const vals = enumVals.get(e.type)
    if (!vals) {
      faltantes.push(`Falta el tipo enum "${e.type}".`)
      continue
    }
    const missing = e.values.filter((v) => !vals.has(v))
    if (missing.length) faltantes.push(`Al enum "${e.type}" le faltan valores: ${missing.join(', ')}.`)
  }

  const uniqueSets = new Set(actual.uniq.map((u) => `${u.t}|${[...u.cols].sort().join(',')}`))
  for (const u of expected.uniques) {
    if (!byTable.has(u.table)) continue // ya reportada como tabla faltante
    if (!uniqueSets.has(`${u.table}|${[...u.columns].sort().join(',')}`))
      faltantes.push(`Falta el índice único de "${u.table}" (${u.columns.join(', ')}); upsert / ON CONFLICT fallarían.`)
  }
  return { faltantes, avisos }
}

async function main() {
  const onVercel = process.env.VERCEL === '1'
  if (process.env.OMITIR_VERIFICACION_ESQUEMA === '1') {
    console.warn('⚠ Verificación de esquema OMITIDA (OMITIR_VERIFICACION_ESQUEMA=1).')
    return 0
  }
  if (!onVercel && process.env.VERIFICAR_ESQUEMA !== '1' && !forced) return 0
  const url = process.env.DIRECT_URL || process.env.DATABASE_URL
  const strict = process.env.ESQUEMA_ESTRICTO === '1'
  if (!url) {
    console.warn('⚠ Verificación de esquema: no hay DIRECT_URL ni DATABASE_URL.')
    return strict ? 3 : 0
  }
  const db = new PrismaClient({ datasourceUrl: url })
  try {
    const expected = expectedSchema()
    const result = compareSchema(expected, await actualSchema(db))
    // Multiempresa: cada empresa tiene su esquema t_<slug> con las mismas tablas; también deben estar al día.
    const tenants = await db.$queryRaw`SELECT nspname AS s FROM pg_namespace WHERE nspname ~ '^t_[a-z0-9_]+$' ORDER BY 1`
    for (const { s } of tenants) {
      const r = compareSchema(expected, await actualSchema(db, s))
      result.faltantes.push(...r.faltantes.map((f) => `[empresa ${s}] ${f}`))
    }
    result.empresas = tenants.length
    if (asJson) {
      console.log(JSON.stringify(result))
    } else if (result.faltantes.length) {
      console.error('✖ La base de datos NO tiene todo lo que este código necesita (¿migración pendiente?):')
      for (const f of result.faltantes) console.error(`   - ${f}`)
      console.error('  Aplique la migración de docs/migraciones/ en la base ANTES de desplegar (en las empresas: node scripts/migrar-empresas.mjs <archivo.sql>); el despliegue se detiene aquí.')
    } else {
      console.log(`✔ Esquema de la base al día con prisma/schema.prisma en public y ${result.empresas} empresa(s) (${result.avisos.length} aviso(s) menores).`)
    }
    if (!asJson) for (const a of result.avisos.slice(0, 20)) console.log(`   · ${a}`)
    return result.faltantes.length ? 1 : 0
  } catch (e) {
    console.warn(`⚠ Verificación de esquema: no se pudo leer la base (${String(e?.message || e?.errorCode || e?.name || e).trim().split('\n')[0].slice(0, 200)}).`)
    return strict ? 3 : 0
  } finally {
    await db.$disconnect().catch(() => {})
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().then((code) => process.exit(code))
}
