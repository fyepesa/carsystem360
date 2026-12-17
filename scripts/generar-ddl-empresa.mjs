#!/usr/bin/env node
// Genera lib/plataforma/ddl.generated.ts: el SQL que crea TODAS las tablas en el esquema de una empresa nueva.
// Se genera desde prisma/schema.prisma, así que cada cambio de esquema exige volver a correrlo:
//   node scripts/generar-ddl-empresa.mjs
// La prueba tests/plataforma-ddl.test.ts falla si el archivo quedó desactualizado.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

export function generarDdl() {
  const sql = execFileSync('npx', ['prisma', 'migrate', 'diff', '--from-empty', '--to-schema-datamodel', 'prisma/schema.prisma', '--script'], {
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL || 'postgresql://x@localhost/x', DIRECT_URL: process.env.DIRECT_URL || 'postgresql://x@localhost/x' },
  })
  const statements = sql
    .split('\n')
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
    .split(/;\s*\n/)
    .map((s) => s.trim().replace(/;$/, ''))
    .filter(Boolean)
  const hash = createHash('sha256').update(readFileSync('prisma/schema.prisma')).digest('hex').slice(0, 16)
  return { statements, hash }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { statements, hash } = generarDdl()
  const body = `// ARCHIVO GENERADO por scripts/generar-ddl-empresa.mjs. No editar a mano.\n// SQL para crear las tablas en el esquema de una empresa nueva (se ejecuta con search_path = esquema de la empresa).\nexport const SCHEMA_HASH = '${hash}'\nexport const TENANT_DDL: string[] = ${JSON.stringify(statements, null, 2)}\n`
  writeFileSync('lib/plataforma/ddl.generated.ts', body)
  console.log(`lib/plataforma/ddl.generated.ts: ${statements.length} sentencias (esquema ${hash}).`)
}
