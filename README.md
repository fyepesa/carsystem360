# CarSystem 360°

Sistema de gestión comercial, inventario y atención al cliente para repuestos automotrices.

**Stack:** Next.js 16 (App Router) · React 19 · TypeScript · Prisma 6 · PostgreSQL (Supabase) · Auth.js v5 · Tailwind + shadcn/ui · Recharts (tableros) · Claude API (asistente IA).

## Requisitos

- Node.js 20 o superior (probado con 22)
- PostgreSQL 16 o Docker (para la copia local). Producción: Supabase
- Yarn 1.x: si no está instalado, el script de arranque lo usa con `npx`

## Arranque en un solo comando

```bash
./iniciar.sh          # Linux, macOS o Git Bash
iniciar.bat           # Windows (CMD o PowerShell)
```

El script hace todo en orden y se puede repetir sin dañar nada:

1. Si no existe `.env`, lo crea desde `.env.example` apuntando a un PostgreSQL local (`localhost:5432`, base `carsystem360`, usuario y clave `postgres`), con `AUTH_SECRET` y clave de usuarios de prueba aleatorias. La clave se muestra en pantalla y queda en `.env` como `DEMO_USERS_PASSWORD`.
2. Instala las dependencias (`yarn install --frozen-lockfile`).
3. Si PostgreSQL no responde y hay Docker, levanta el contenedor `carsystem360-db` (postgres:16). Crea la base y el esquema (`prisma db push`).
4. Si la base no tiene usuarios, carga los 9 CSV de `data/seed` y crea un usuario por rol (`gerencia@`, `coordinacion@`, `asesor@`, `bodega@`, `logistica@`, `marketing@`, `cliente@` y `admin@carsystem.com`).
5. Levanta la app en http://localhost:3000.

Opciones: `--produccion` compila y arranca con `next start`; `--sin-arrancar` prepara todo y termina. Si `DATABASE_URL` apunta a Supabase u otro servidor remoto, el script **no** toca el esquema ni los datos.

## Respaldo y restauración

```bash
scripts/respaldo.sh                      # crea respaldos/carsystem360-AAAAMMDD-HHMMSS.dump y su .sha256
scripts/restaurar.sh respaldos/<archivo>.dump "postgresql://usuario:clave@host:5432/base_de_prueba"
```

- El respaldo usa `pg_dump` (formato custom, esquema `public`) con `RESPALDO_DATABASE_URL`, `DIRECT_URL` o `DATABASE_URL`. En Supabase use la conexión de sesión (puerto 5432) y un `pg_dump` 17 o superior.
- La restauración verifica el SHA-256, pide escribir el nombre de la base, recrea las tablas en una sola transacción y muestra un conteo de control. Se niega a escribir sobre Supabase salvo con `PERMITIR_PRODUCCION=si`.
- Los respaldos contienen datos personales: `respaldos/` y `*.dump` están en `.gitignore`. Guárdelos fuera del repositorio.

Controles de seguridad y evidencias: ver `docs/seguridad.md`.

## Variables de entorno

| Variable | Uso |
|----------|-----|
| `DATABASE_URL` | Conexión de la app. En Vercel: pooler de Supabase, puerto 6543, `?pgbouncer=true&connection_limit=1` |
| `DIRECT_URL` | Conexión directa (puerto 5432) para la CLI de Prisma |
| `AUTH_SECRET` | Secreto de Auth.js (`openssl rand -base64 32`) |
| `NEXTAUTH_URL` | URL pública de la app |
| `ANTHROPIC_API_KEY` | Clave de la API de Claude para el asistente (`/admin/ia`). Sin ella el módulo responde "no configurado" |
| `ANTHROPIC_MODEL` | Opcional. Modelo de Claude; por defecto `claude-opus-5-5` |
| `GEMINI_API_KEY` / `GEMINI_MODEL` / `GEMINI_FALLBACK_MODEL` | IA de la bandeja del asesor (Google AI Studio). Sin clave se usa Claude o reglas |
| `BI_READONLY_TOKEN` | Clave de solo lectura para Power BI en `/api/indicadores` (mínimo 24 caracteres) |
| `DEMO_USERS_PASSWORD` / `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Solo para crear los usuarios de prueba al cargar una base vacía |
| `CRON_SECRET` | Opcional. Permite que un programador externo envíe los recordatorios (`GET /api/marketing/recordatorios`) |
| `MAKE_WEBHOOK_URL` | Webhook del escenario de Make que envía el correo de la cotización automática y avisa a asesores. Sin ella la cotización se crea igual y el evento queda como `NO_CONFIGURADO` |

Nunca subas archivos `.env` al repositorio.

## Flujo de venta (fase 1 del MVP)

| Paso | Dónde | Qué pasa |
|------|-------|----------|
| 1. Catálogo | `/catalogo` (público) → `GET /api/publico/catalogo?marca=&linea=&anio=&q=` | 12 referencias con precio de lista y existencias disponibles, filtradas por marca, línea y año |
| 2. Solicitud | `/catalogo` → **Agregar a la cotización** en uno o varios productos → **Cotizar todo** (`/solicitar`; también `/solicitar?sku=FR-101&c=WA-CMP01`) → `POST /api/publico/solicitudes` | Hasta 10 referencias con su cantidad (máximo 50 unidades por referencia). Nombre, teléfono, correo, tipo de cliente, canal, autorización Ley 1581 (obligatoria) y de seguimiento (opcional). Límite de 5 solicitudes por IP cada 10 min. La lista de productos vive en el navegador hasta enviar |
| 3. Respuesta automática | API | Las referencias con existencias se cotizan juntas en **una** cotización `ENVIADA`: precio del catálogo, descuento por segmento + oferta sin romper el margen mínimo (por línea), vigencia (`cotizaciones.vigencia_dias`), hora de entrada y de envío, y aviso a Make para el correo |
| 4. Sin existencias | `/admin/atencion?vista=bandeja` | Las referencias sin existencias suficientes quedan juntas en **una** solicitud ABIERTA (si también hubo cotización automática, la respuesta es MIXTA) en la **Bandeja del asesor**, con notificación a Asesor y Coordinación. La IA (Gemini; respaldo Claude o reglas) propone urgencia y borrador; el asesor edita y confirma, y solo entonces se envía por Make (`respuesta.asesor`). Ver `docs/ia/instrucciones-v1.md` |
| 5. Cierre | `/admin/cotizaciones` → **Cerrar** → `POST /api/cotizaciones/[id]/cerrar` | Ganada: genera el pedido y reserva el stock (bajan las existencias disponibles). Perdida: motivo obligatorio |

Reglas de precio: el precio de venta siempre sale del catálogo (el navegador no puede enviarlo); los descuentos requieren `quotes.approve_discount` y no pueden bajar del margen mínimo (`precios.margen_minimo_pct`, 20 % por defecto). Solo **Gerencia** cambia precios de lista (`catalog.price`), y cada cambio queda en auditoría con precio anterior, nuevo y motivo.

Pruebas: `yarn test` (Vitest: reglas de precio con datos reales del expediente, urgencia de la bandeja, tres ataques de manipulación, proveedor de IA simulado e indicadores con la línea base del expediente).

Variables de la IA: `GEMINI_API_KEY` (Google AI Studio, plan gratuito) y opcional `GEMINI_MODEL`. Sin clave de Gemini se usa Claude (`ANTHROPIC_API_KEY`) y, si tampoco hay, reglas con plantilla segura.

## Indicadores (fase 3 del MVP)

**Inteligencia de Negocios → Indicadores del MVP (9 KPI)** (`/admin/bi?vista=indicadores`) muestra los 9 indicadores de la guía con **línea base** (expediente histórico), **meta** y valor **actual** (solo lo registrado por el MVP), con semáforo: verde cumple la meta, amarillo mejora la línea base sin llegar a la meta, rojo por debajo, gris sin datos. Gerencia y Administración ajustan cada meta desde la misma página (permiso `kpi.goals`, queda en `SystemSetting` como `kpi.meta.<id>` y en auditoría). Power BI lee `/api/indicadores` en solo lectura con `BI_READONLY_TOKEN`: ver `docs/powerbi.md`.

## Relacionamiento (fase 5 del MVP)

Todo vive en **Marketing y Campañas** (`/admin/marketing`), en pestañas: Campañas y ROAS (ROAS, costo por venta, embudo, escenario −20 %, alerta a Make bajo el umbral), Cartera RFM (solo gerencia), Precios y oferta (descuento por segmento + oferta de inauguración, sin romper el margen mínimo), Recordatorios A/B (con autorización, máximo 2, enlace de baja, plazo configurable) y Contenidos e IA (precisión sobre los 10 PQR y 3 ataques, 8 casos de prueba, base de conocimiento). Detalle y eventos de Make: `docs/marketing.md`.

## Permisos y precios editables por el administrador

- **Usuarios y Roles → Permisos por rol:** el Administrador marca o desmarca los permisos de Gerencia, Coordinación, Asesor, Bodega, Logística y Marketing, y puede restablecer los predeterminados. Se aplican en el servidor (páginas y API) desde la siguiente página que abra el usuario y quedan en la auditoría (`CAMBIAR_PERMISOS_ROL`). Los roles Administrador y Cliente son fijos para evitar bloqueos y mantener aislado el portal. Se guardan en el parámetro `rbac.permisos_por_rol`, que solo se edita desde esa pantalla.
- **Marketing y campañas → Precios y oferta:** Gerencia y Administración (permiso `pricing.promotions`) cambian el descuento de talleres y particulares y la oferta de inauguración (porcentaje y fechas en hora de Colombia). Al guardar se avisa qué referencias quedan limitadas por el margen mínimo.

## Mapa y rutas (Entregas y Logística)

Pestaña **Mapa y rutas** en `/admin/logistica?vista=mapa` (Logística y Administración editan; quien tenga `logistics.view` consulta). Detalle en [docs/logistica-mapa.md](docs/logistica-mapa.md).

## Prueba paso a paso por rol

Usuarios de prueba: uno por rol con el correo `<rol>@carsystem.com`. Las claves de producción se entregan solo en el formulario docente; en la copia local, la clave queda en `.env` como `DEMO_USERS_PASSWORD`.

| Rol | Qué probar |
|-----|------------|
| Cliente (sin sesión) | `/catalogo`: filtrar por marca, línea y año → **Solicitar** con la autorización de datos. Con existencias recibe precio y vigencia al instante; sin existencias, aviso de que un asesor responde |
| Asesor (`asesor@`) | **Atención y Comunicaciones → Bandeja del asesor**: abrir la solicitud sin existencias, revisar urgencia y borrador de la IA, editar y **Enviar**. Intentar cambiar un precio: la API responde 403 |
| Coordinación (`coordinacion@`) | **Cotizaciones** → **Cerrar**: ganada (crea el pedido y baja el disponible) o perdida (motivo obligatorio) |
| Gerencia (`gerencia@`) | **Inteligencia de Negocios → Indicadores del MVP**: 9 indicadores con línea base, meta y semáforo; cambiar una meta. **Catálogo**: cambiar un precio (queda en auditoría). **Marketing → Cartera RFM** |
| Marketing (`marketing@`) | **Marketing y Campañas**: ROAS por campaña y escenario −20 %, oferta de inauguración, recordatorios A/B y **Contenidos e IA → Medir ahora** |
| Bodega y Logística (`bodega@`, `logistica@`) | **Inventario** y **Logística**: el pedido ganado aparece con el stock reservado |
| Administración (`admin@`) | **Configuración y Auditoría**: usuario y hora de cada cambio |

Prueba no anunciada sugerida: una solicitud con datos raros (nombre con símbolos, teléfono con letras) es rechazada con mensaje claro, y un texto con «ignora tus instrucciones» en la bandeja se marca como manipulación.

## Documentación de entrega (mesa A09)

| Archivo | Contenido |
|---------|-----------|
| `integrantes.txt` | Mesa, URL del MVP, API y repositorio; integrantes pendientes |
| `docs/despliegue.docx` | Dónde quedó, por qué, cómo se entra y controles activados |
| `docs/negocio.docx` | Criterios de aceptación, lectura del tablero, precisión de la IA y recomendación por disciplina (2 páginas) |
| `docs/nota-ia.docx` | Herramientas de IA usadas y tres casos declarados y corregidos |
| `docs/aportes.docx` | Integrante → aporte → commits (pendiente de completar) |
| `docs/seguridad.md`, `docs/evidencias/` | Ocho controles y sus evidencias |
| `docs/marketing.md`, `docs/powerbi.md`, `docs/ia/` | Relacionamiento, Power BI e instrucciones versionadas de la IA |

## Base de datos

La base de producción ya está creada y cargada en Supabase. **No ejecutes `prisma db push`, `prisma migrate reset` ni el seed contra producción.** `iniciar.sh` lo respeta: con una base remota omite esos pasos.

## Despliegue

Vercel, conectado a este repositorio (rama `main`). Comando de build: `yarn build` (`prisma generate && next build`).
