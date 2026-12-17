#!/usr/bin/env node
// Aplica una migración SQL (docs/migraciones/*.sql) en el esquema de CADA empresa (t_<slug>).
// El esquema `public` (empresa principal) se migra como siempre; este script solo recorre las empresas.
// Cada empresa se migra en su propia transacción con search_path = su esquema: si falla, esa empresa queda igual.
//
// Uso:
//   node scripts/migrar-empresas.mjs docs/migraciones/AAAA-MM-DD-nombre.sql            → simulación (no escribe)
//   node scripts/migrar-empresas.mjs docs/migraciones/AAAA-MM-DD-nombre.sql --aplicar  → aplica
// Conexión: DIRECT_URL (o DATABASE_URL). La migración no debe calificar tablas con "public.".
import { readFileSync } from 'node:fs'
import pkg from '@prisma/client'

const { PrismaClient } = pkg
const [file] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const aplicar = process.argv.includes('--aplicar')
if (!file) {
  console.error('Indique el archivo SQL de la migración.')
  process.exit(2)
}
const sql = readFileSync(file, 'utf8')
if (/\bpublic\s*\./i.test(sql)) {
  console.error('La migración califica tablas con "public.": quítelo para que aplique en el esquema de cada empresa.')
  process.exit(2)
}
const statements = sql
  .split('\n')
  .filter((l) => !l.trim().startsWith('--'))
  .join('\n')
  .split(/;\s*\n/)
  .map((s) => s.trim().replace(/;$/, ''))
  .filter((s) => s && !/^(BEGIN|COMMIT)$/i.test(s))

const db = new PrismaClient({ datasourceUrl: process.env.DIRECT_URL || process.env.DATABASE_URL })
const schemas = (await db.$queryRaw`SELECT nspname AS s FROM pg_namespace WHERE nspname ~ '^t_[a-z0-9_]+$' ORDER BY 1`).map((r) => r.s)
console.log(`${schemas.length} empresa(s); ${statements.length} sentencia(s) en ${file}. ${aplicar ? 'APLICANDO' : 'Simulación (use --aplicar)'}.`)
let fallas = 0
for (const s of schemas) {
  try {
    await db.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${s}"`)
        for (const st of statements) await tx.$executeRawUnsafe(st)
        if (!aplicar) throw Object.assign(new Error('simulación'), { simulacion: true })
      },
      { timeout: 120_000 },
    )
    console.log(`✔ ${s}`)
  } catch (e) {
    if (e?.simulacion) console.log(`✔ ${s} (simulación: se puede aplicar)`)
    else {
      fallas++
      console.error(`✖ ${s}: ${String(e?.message ?? e).split('\n')[0]}`)
    }
  }
}
await db.$disconnect()
process.exit(fallas ? 1 : 0)
