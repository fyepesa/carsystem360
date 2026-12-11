#!/usr/bin/env node
// Recrea desde cero la base DESECHABLE de las pruebas de punta a punta y carga el seed de demostración.
// Se niega a correr contra Supabase, poolers o hosts que no sean locales.
import { execSync } from 'node:child_process'

const url = process.env.E2E_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/cs360_e2e'
const host = new URL(url).hostname
if (/supabase|pooler/i.test(url) || !['localhost', '127.0.0.1', 'postgres'].includes(host)) {
  console.error(`✖ E2E_DATABASE_URL debe ser una base local desechable (host actual: ${host}). No se toca nada.`)
  process.exit(1)
}
const env = { ...process.env, DATABASE_URL: url, DIRECT_URL: url, DEMO_USERS_PASSWORD: process.env.E2E_PASSWORD ?? 'E2e-Demo-2026!', ADMIN_EMAIL: '', ADMIN_PASSWORD: '' }
const run = (cmd) => execSync(cmd, { env, stdio: 'inherit' })
run('npx prisma db push --force-reset --skip-generate')
run('npx tsx scripts/seed.ts')
// La base recién creada debe pasar la misma verificación de esquema que corre antes de cada despliegue.
run('node scripts/verificar-esquema.mjs --forzar')
console.log('✔ Base de pruebas E2E lista.')
