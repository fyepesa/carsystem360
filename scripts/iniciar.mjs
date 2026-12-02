#!/usr/bin/env node
// Arranque en un solo comando (lo llaman iniciar.sh e iniciar.bat).
// 1. Crea .env desde .env.example si falta, con valores para un PostgreSQL local.
// 2. Instala dependencias.
// 3. Si la base es local: la levanta con Docker si no responde, crea el esquema y carga data/seed si está vacía.
//    Si la base es Supabase (producción) no toca el esquema ni los datos.
// 4. Levanta la aplicación en http://localhost:3000.
//
// Opciones: --produccion (compila y arranca con next start), --sin-arrancar (prepara todo y termina).
import { spawnSync, spawn } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
process.chdir(ROOT)
const args = new Set(process.argv.slice(2))
const WIN = process.platform === 'win32'
const LOCAL_URL = 'postgresql://postgres:postgres@localhost:5432/carsystem360'

const paso = (n, t) => console.log(`\n[${n}/5] ${t}`)
const ok = (t) => console.log(`  ✔ ${t}`)
const aviso = (t) => console.log(`  ! ${t}`)
function fallar(t) {
  console.error(`\n  ✖ ${t}`)
  process.exit(1)
}
function run(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit', shell: WIN, env: process.env, ...opts })
  return r.status === 0
}
function quiet(cmd, cmdArgs) {
  const r = spawnSync(cmd, cmdArgs, { stdio: 'pipe', shell: WIN && cmd !== process.execPath, env: process.env, encoding: 'utf8' })
  return { ok: r.status === 0, status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }
}

// ── 0. Requisitos ──
const major = Number(process.versions.node.split('.')[0])
if (major < 20) fallar(`Se necesita Node.js 20 o superior (tiene ${process.versions.node}). Descárguelo en https://nodejs.org`)

// ── 1. Variables de entorno ──
paso(1, 'Variables de entorno (.env)')
if (!existsSync('.env')) {
  if (!existsSync('.env.example')) fallar('No existe .env.example')
  copyFileSync('.env.example', '.env')
  const demo = `Demo-${randomBytes(6).toString('base64url')}`
  let env = readFileSync('.env', 'utf8')
  const set = (k, v) => {
    const re = new RegExp(`^${k}=.*$`, 'm')
    env = re.test(env) ? env.replace(re, `${k}="${v}"`) : `${env}\n${k}="${v}"\n`
  }
  set('DATABASE_URL', LOCAL_URL)
  set('DIRECT_URL', LOCAL_URL)
  set('AUTH_SECRET', randomBytes(32).toString('base64'))
  set('NEXTAUTH_URL', 'http://localhost:3000')
  set('DEMO_USERS_PASSWORD', demo)
  writeFileSync('.env', env)
  ok('Se creó .env con un PostgreSQL local (localhost:5432, base carsystem360).')
  ok(`Clave de los usuarios de prueba de esta copia: ${demo} (queda en .env como DEMO_USERS_PASSWORD).`)
} else {
  ok('Ya existe .env: se usa tal como está.')
}
// Carga .env en este proceso (sin dependencias: todavía no se han instalado).
for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
  if (!m || process.env[m[1]]) continue
  process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
const dbUrl = process.env.DATABASE_URL ?? ''
if (!dbUrl || dbUrl.includes('[TU_')) fallar('DATABASE_URL en .env tiene el valor de ejemplo. Escriba la cadena de su base o borre .env para usar la local.')
if (!process.env.DIRECT_URL || process.env.DIRECT_URL.includes('[TU_')) process.env.DIRECT_URL = dbUrl
if (!process.env.AUTH_SECRET || process.env.AUTH_SECRET.startsWith('genera_')) fallar('AUTH_SECRET en .env tiene el valor de ejemplo.')
let host = ''
try {
  host = new URL(dbUrl).hostname
} catch {
  fallar('DATABASE_URL no es una cadena de conexión válida.')
}
const remota = /supabase\.(co|com)$/.test(host) || !['localhost', '127.0.0.1', '::1', 'db', 'postgres'].includes(host)

// ── 2. Dependencias ──
paso(2, 'Dependencias (yarn install)')
const yarn = quiet('yarn', ['--version']).ok ? ['yarn', []] : ['npx', ['--yes', 'yarn@1.22.22']]
if (!run(yarn[0], [...yarn[1], 'install', '--frozen-lockfile', '--non-interactive'])) fallar('Falló la instalación de dependencias.')
ok('Dependencias instaladas y cliente de Prisma generado.')

// ── 3. Base de datos ──
paso(3, 'Base de datos')
const prisma = (a, o) => run(yarn[0], [...yarn[1], 'prisma', ...a], o)
// 0 = responde; 2 = el servidor responde y la base no existe (prisma db push la crea).
const responde = () => [0, 2].includes(quiet(process.execPath, ['scripts/db-estado.mjs']).status ?? 1)

if (remota) {
  aviso(`La base es remota (${host}). No se crea el esquema ni se cargan datos: se asume que ya está lista.`)
} else {
  if (!responde()) {
    const port = new URL(dbUrl).port || '5432'
    if (quiet('docker', ['--version']).ok) {
      aviso('PostgreSQL no responde: se levanta un contenedor Docker «carsystem360-db».')
      const existe = quiet('docker', ['inspect', 'carsystem360-db']).ok
      const u = new URL(dbUrl)
      const up = existe
        ? run('docker', ['start', 'carsystem360-db'])
        : run('docker', ['run', '-d', '--name', 'carsystem360-db', '-e', `POSTGRES_USER=${decodeURIComponent(u.username || 'postgres')}`,
            '-e', `POSTGRES_PASSWORD=${decodeURIComponent(u.password || 'postgres')}`, '-e', `POSTGRES_DB=${u.pathname.slice(1) || 'carsystem360'}`,
            '-p', `${port}:5432`, '-v', 'carsystem360-pgdata:/var/lib/postgresql/data', 'postgres:16'])
      if (!up) fallar('No se pudo levantar el contenedor de PostgreSQL.')
      let listo = false
      for (let i = 0; i < 30 && !listo; i++) {
        spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},2000)'])
        listo = responde()
      }
      if (!listo) fallar('PostgreSQL no respondió a tiempo.')
    } else {
      fallar(`No hay PostgreSQL en ${host}:${port}. Instale PostgreSQL 16 (o Docker) y cree la base, o ajuste DATABASE_URL en .env.`)
    }
  }
  ok('PostgreSQL responde.')
  if (!prisma(['db', 'push', '--skip-generate'])) fallar('No se pudo crear el esquema.')
  ok('Esquema al día.')
}

// ── 4. Datos iniciales ──
paso(4, 'Datos iniciales (data/seed)')
if (remota) {
  ok('Se omite: base remota.')
} else {
  const r = quiet(process.execPath, ['scripts/db-estado.mjs', '--contar'])
  const usuarios = Number(/usuarios=(\d+)/.exec(r.out)?.[1] ?? 'NaN')
  if (usuarios === 0) {
    if (!process.env.DEMO_USERS_PASSWORD) fallar('Defina DEMO_USERS_PASSWORD en .env para crear los usuarios de prueba.')
    if (!run(yarn[0], [...yarn[1], 'tsx', 'scripts/seed.ts'])) fallar('Falló la carga de datos.')
    ok('Datos del expediente cargados (9 archivos CSV).')
  } else if (Number.isFinite(usuarios)) {
    ok(`La base ya tiene ${usuarios} usuarios: no se recarga.`)
  } else {
    fallar(`No se pudo contar los usuarios: ${r.out.slice(0, 300)}`)
  }
}

// ── 5. Aplicación ──
paso(5, 'Aplicación')
if (args.has('--sin-arrancar')) {
  ok('Listo. Para arrancar: yarn dev')
  process.exit(0)
}
if (args.has('--produccion') && !run(yarn[0], [...yarn[1], 'build'])) fallar('Falló la compilación.')
console.log('\n  Abra http://localhost:3000  (Ctrl+C para detener)\n')
const app = spawn(yarn[0], [...yarn[1], args.has('--produccion') ? 'start' : 'dev'], { stdio: 'inherit', shell: WIN, env: process.env })
app.on('exit', (code) => process.exit(code ?? 0))
