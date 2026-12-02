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
| `MAKE_WEBHOOK_URL` | Webhook del escenario de Make que envía el correo de la cotización automática y avisa a asesores. Sin ella la cotización se crea igual y el evento queda como `NO_CONFIGURADO` |

Nunca subas archivos `.env` al repositorio.

## Flujo de venta (fase 1 del MVP)

| Paso | Dónde | Qué pasa |
|------|-------|----------|
| 1. Catálogo | `/catalogo` (público) → `GET /api/publico/catalogo?marca=&linea=&anio=&q=` | 12 referencias con precio de lista y existencias disponibles, filtradas por marca, línea y año |
| 2. Solicitud | `/solicitar?sku=FR-101&c=WA-CMP01` → `POST /api/publico/solicitudes` | Nombre, teléfono, correo, tipo de cliente, canal, autorización Ley 1581 (obligatoria) y de seguimiento (opcional). Límite de 5 solicitudes por IP cada 10 min |
| 3. Respuesta automática | API | Con existencias: precio del catálogo, vigencia (`cotizaciones.vigencia_dias`), hora de entrada y de envío, cotización `ENVIADA` y aviso a Make para el correo |
| 4. Sin existencias | `/admin/bandeja` | Queda ABIERTA en la **Bandeja del asesor**, con notificación a Asesor y Coordinación. La IA (Gemini; respaldo Claude o reglas) propone urgencia y borrador; el asesor edita y confirma, y solo entonces se envía por Make (`respuesta.asesor`). Ver `docs/ia/instrucciones-v1.md` |
| 5. Cierre | `/admin/cotizaciones` → **Cerrar** → `POST /api/cotizaciones/[id]/cerrar` | Ganada: genera el pedido y reserva el stock (bajan las existencias disponibles). Perdida: motivo obligatorio |

Reglas de precio: el precio de venta siempre sale del catálogo (el navegador no puede enviarlo); los descuentos requieren `quotes.approve_discount` y no pueden bajar del margen mínimo (`precios.margen_minimo_pct`, 20 % por defecto). Solo **Gerencia** cambia precios de lista (`catalog.price`), y cada cambio queda en auditoría con precio anterior, nuevo y motivo.

Pruebas: `yarn test` (Vitest: reglas de precio con datos reales del expediente, urgencia de la bandeja, tres ataques de manipulación, proveedor de IA simulado e indicadores con la línea base del expediente).

Variables de la IA: `GEMINI_API_KEY` (Google AI Studio, plan gratuito) y opcional `GEMINI_MODEL`. Sin clave de Gemini se usa Claude (`ANTHROPIC_API_KEY`) y, si tampoco hay, reglas con plantilla segura.

## Indicadores (fase 3 del MVP)

**Inteligencia de Negocios → Indicadores del MVP (9 KPI)** (`/admin/bi?vista=indicadores`) muestra los 9 indicadores de la guía con **línea base** (expediente histórico), **meta** y valor **actual** (solo lo registrado por el MVP), con semáforo: verde cumple la meta, amarillo mejora la línea base sin llegar a la meta, rojo por debajo, gris sin datos. Gerencia y Administración ajustan cada meta desde la misma página (permiso `kpi.goals`, queda en `SystemSetting` como `kpi.meta.<id>` y en auditoría). Power BI lee `/api/indicadores` en solo lectura con `BI_READONLY_TOKEN`: ver `docs/powerbi.md`.

## Base de datos

La base de producción ya está creada y cargada en Supabase. **No ejecutes `prisma db push`, `prisma migrate reset` ni el seed contra producción.**

## Despliegue

Vercel, conectado a este repositorio (rama `main`). Comando de build: `yarn build` (`prisma generate && next build`).
