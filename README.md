# CarSystem 360°

Sistema de gestión comercial, inventario y atención al cliente para repuestos automotrices.

**Stack:** Next.js 16 (App Router) · React 19 · TypeScript · Prisma 6 · PostgreSQL (Supabase) · Auth.js v5 · Tailwind + shadcn/ui · Recharts (tableros) · Claude API (asistente IA).

## Requisitos

- Node.js 22 o superior
- Yarn 1.x (`npm i -g yarn`)
- Base de datos PostgreSQL (producción: Supabase)

## Puesta en marcha local

```bash
yarn install            # instala dependencias y ejecuta `prisma generate`
cp .env.example .env    # completa las variables
yarn dev                # http://localhost:3000
```

## Variables de entorno

| Variable | Uso |
|----------|-----|
| `DATABASE_URL` | Conexión de la app. En Vercel: pooler de Supabase, puerto 6543, `?pgbouncer=true&connection_limit=1` |
| `DIRECT_URL` | Conexión directa (puerto 5432) para la CLI de Prisma |
| `AUTH_SECRET` | Secreto de Auth.js (`openssl rand -base64 32`) |
| `NEXTAUTH_URL` | URL pública de la app |
| `ANTHROPIC_API_KEY` | Clave de la API de Claude para el asistente (`/admin/ia`). Sin ella el módulo responde "no configurado" |
| `ANTHROPIC_MODEL` | Opcional. Modelo de Claude; por defecto `claude-opus-5-5` |

Nunca subas archivos `.env` al repositorio.

## Base de datos

La base de producción ya está creada y cargada en Supabase. **No ejecutes `prisma db push`, `prisma migrate reset` ni el seed contra producción.**

## Despliegue

Vercel, conectado a este repositorio (rama `main`). Comando de build: `yarn build` (`prisma generate && next build`).
