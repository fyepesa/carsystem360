# CarSystem 360°

[![Pruebas](https://github.com/fyepesa/carsystem360/actions/workflows/pruebas.yml/badge.svg?branch=main)](https://github.com/fyepesa/carsystem360/actions/workflows/pruebas.yml)
[![Disponibilidad](https://github.com/fyepesa/carsystem360/actions/workflows/disponibilidad.yml/badge.svg?branch=main)](https://github.com/fyepesa/carsystem360/actions/workflows/disponibilidad.yml)
[![Revisión de secretos](https://github.com/fyepesa/carsystem360/actions/workflows/secretos.yml/badge.svg?branch=main)](https://github.com/fyepesa/carsystem360/actions/workflows/secretos.yml)

ERP web multiempresa para negocios de repuestos automotrices en Colombia. Reúne en un solo sistema las ventas, el inventario por bodegas, las compras, la contabilidad, la logística, el marketing y la atención al cliente.

**Producción:** [carsystem360.vercel.app](https://carsystem360.vercel.app) · [Catálogo público](https://carsystem360.vercel.app/catalogo) · [Registro de empresas](https://carsystem360.vercel.app/registro-empresa)

![Dashboard de CarSystem 360°](docs/imagenes/dashboard.png)

## Contenido

- [Estado del proyecto](#estado-del-proyecto)
- [Módulos](#módulos)
- [Tecnologías y arquitectura](#tecnologías-y-arquitectura)
- [Instalación local](#instalación-local)
- [Variables de entorno](#variables-de-entorno)
- [Cómo funciona](#cómo-funciona)
- [Seguridad y privacidad](#seguridad-y-privacidad)
- [Pruebas](#pruebas)
- [Despliegue y migraciones](#despliegue-y-migraciones)
- [Operación: monitoreo y respaldos](#operación-monitoreo-y-respaldos)
- [Prueba paso a paso por rol](#prueba-paso-a-paso-por-rol)
- [Documentación](#documentación)
- [Historial de versiones](#historial-de-versiones)

## Estado del proyecto

Todo lo descrito aquí está construido y fusionado en `main`. Estas partes necesitan una cuenta, un dato o una clave externa para operar de verdad:

| Función | Hoy | Qué falta |
|---|---|---|
| Factura electrónica DIAN | Numera, valida y calcula el CUFE en modo **simulado**: no transmite a la DIAN | Contratar un proveedor tecnológico, cargar la resolución de numeración y superar la habilitación |
| Siigo y Alegra | Los comprobantes quedan preparados para enviar | Credenciales. No se ha probado con cuentas reales |
| Shopify y WooCommerce | Conectores construidos y probados con datos simulados | Conectar la primera tienda real |
| Correo con Resend | Envía con remitente de prueba si no hay dominio | Verificar un dominio propio para escribir a cualquier cliente |
| Respaldo diario | Flujo de GitHub Actions construido y validado en local | Cargar el secreto `SUPABASE_RESPALDO_URL`: sin él, el flujo falla y **no hay respaldo automático** |
| Marca por empresa | Los correos y el encabezado muestran «Carsystem» en todas las empresas | Desarrollo pendiente |

El plan de cuentas y las tarifas de impuestos son parámetros editables y los debe validar un contador antes de usarlos con cifras reales.

## Módulos

| Módulo | Qué incluye |
|---|---|
| **Dashboard** | Ventas, tasa de cierre, embudo comercial y diferencias de inventario |
| **CRM y Clientes** | Clientes (talleres y particulares) y registro de autorizaciones de datos |
| **Catálogo y Productos** | Productos, compatibilidad por marca, línea y año, y precios de lista |
| **Inventario** | Existencias por bodega, bodegas, traslados, conteos físicos y kardex valorizado a costo promedio ponderado |
| **Cotizaciones** | Creación, descuentos con margen mínimo y cierre ganado o perdido con motivo |
| **Ventas y Pedidos** | Pedidos, pagos, facturas electrónicas, cartera y crédito, y pedidos de tiendas en línea |
| **Entregas y Logística** | Rutas programadas y mapa con optimización de rutas |
| **Atención y Comunicaciones** | Interacciones por canal y bandeja del asesor con ayuda de IA |
| **Marketing y Campañas** | ROAS, cartera RFM, precios y ofertas, recordatorios A/B, e-mail marketing y contenidos |
| **PQR y Garantías** | PQR y solicitudes de datos personales (habeas data) con plazos legales |
| **Proveedores y Compras** | Órdenes de compra, reorden sugerido por proveedor y cuentas por pagar |
| **Contabilidad** | Partida doble, plan de cuentas, terceros, impuestos, libros, informes, cierres e integraciones |
| **Inteligencia de Negocios** | Rentabilidad, clientes e inventario, y 9 indicadores con línea base, meta y semáforo |
| **IA y Automatizaciones** | Asistente con Claude sobre los datos del negocio |
| **Usuarios y Roles** | Usuarios, permisos editables por rol y aprobación de empresas |
| **Configuración y Auditoría** | Parámetros, auditoría, monitoreo, respaldos y canales de venta |

Fuera del panel hay un **catálogo público** con carrito de cotización, un **portal del cliente**, la **política de datos** (`/privacidad`) y el **registro de empresas**.

| Catálogo público | Inventario por bodega |
|---|---|
| ![Catálogo público](docs/imagenes/catalogo.png) | ![Inventario](docs/imagenes/inventario.png) |
| **Contabilidad** | **Marketing y campañas** |
| ![Contabilidad](docs/imagenes/contabilidad.png) | ![Marketing y campañas](docs/imagenes/marketing.png) |

## Tecnologías y arquitectura

| Capa | Tecnología |
|---|---|
| Aplicación | Next.js 16 (App Router), React 19, TypeScript |
| Interfaz | Tailwind CSS, shadcn/ui (Radix), Recharts, Leaflet con OpenStreetMap |
| Datos | PostgreSQL en Supabase, Prisma 6 |
| Sesión y permisos | Auth.js v5, bcrypt, permisos por rol verificados en el servidor |
| IA | Claude (asistente) y Gemini (bandeja del asesor), con reglas de respaldo |
| Correo | Resend, con Make como respaldo |
| Calidad | Vitest, Playwright, GitHub Actions, gitleaks |
| Alojamiento | Vercel, con tareas programadas en `vercel.json` |

```mermaid
flowchart LR
  V[Visitante] --> W[Catálogo público]
  E[Equipo de la empresa] --> A[Panel de administración]
  T[Shopify / WooCommerce] -- avisos firmados --> API
  W --> API[API en Vercel<br/>sesión, permisos y límites]
  A --> API
  API --> D{Empresa<br/>de la sesión}
  D --> P[(Esquema public<br/>empresa principal)]
  D --> S[(Esquema t_empresa<br/>una por cliente)]
  API --> X[Resend · Claude · Gemini<br/>Proveedor DIAN · Siigo · Alegra]
```

Estructura del repositorio:

```text
app/          Páginas (público, portal, admin) y rutas de la API
components/   Interfaz: ui/ (base), admin/ (módulos), viz/ (gráficos), public/
lib/          Reglas de negocio: contabilidad/, canales/, integraciones/, plataforma/ (multiempresa)
prisma/       Esquema de la base de datos
scripts/      Arranque, carga inicial, respaldo, restauración, migraciones y verificación
tests/        Pruebas de reglas, flujos y concurrencia (Vitest)
e2e/          Pruebas de punta a punta (Playwright)
data/seed/    Datos de demostración (9 CSV)
docs/         Guías, migraciones SQL y evidencias
```

## Instalación local

**Requisitos:** Node.js 22 o superior, y PostgreSQL 16 o Docker. Yarn 1.x es opcional: si no está instalado, el script lo usa con `npx`.

```bash
git clone https://github.com/fyepesa/carsystem360.git
cd carsystem360
./iniciar.sh          # Linux, macOS o Git Bash
iniciar.bat           # Windows (CMD o PowerShell)
```

El script se puede repetir sin dañar nada y hace todo en orden:

1. Si no existe `.env`, lo crea para un PostgreSQL local (`localhost:5432`, base `carsystem360`, usuario y clave `postgres`), con un `AUTH_SECRET` y una clave de usuarios de prueba aleatorios. La clave se muestra en pantalla y queda en `.env` como `DEMO_USERS_PASSWORD`.
2. Instala las dependencias.
3. Si PostgreSQL no responde y hay Docker, levanta el contenedor `carsystem360-db`. Luego crea el esquema.
4. Si la base no tiene usuarios, carga los datos de demostración y un usuario por rol.
5. Levanta la aplicación en http://localhost:3000.

| Opción | Efecto |
|---|---|
| `--produccion` | Compila y arranca con `next start` |
| `--sin-arrancar` | Prepara todo y termina |

Si `DATABASE_URL` apunta a Supabase u otro servidor remoto, el script **no** toca el esquema ni los datos.

## Variables de entorno

Solo las cuatro primeras son obligatorias. Sin las demás, la función correspondiente queda desactivada o usa su alternativa. La plantilla está en `.env.example`; nunca suba archivos `.env` al repositorio.

| Variable | Uso |
|---|---|
| `DATABASE_URL` | **Obligatoria.** Conexión de la aplicación. En Vercel: pooler de Supabase, puerto 6543, con `?pgbouncer=true&connection_limit=1` |
| `DIRECT_URL` | **Obligatoria.** Conexión por el puerto 5432 para Prisma y la verificación de esquema. En Vercel use el *Session pooler* |
| `AUTH_SECRET` | **Obligatoria.** Secreto de sesión (`openssl rand -base64 32`) |
| `NEXTAUTH_URL` | **Obligatoria en producción.** URL pública. También forma la dirección de los avisos de las tiendas |

<details>
<summary><strong>Variables opcionales por función</strong></summary>

| Función | Variables |
|---|---|
| Base de datos | `DB_POOL_SIZE`: conexiones por cliente de Prisma (5 por defecto) |
| Asistente de IA | `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` (por defecto `claude-opus-5-5`) |
| Bandeja del asesor y rutas | `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL`. Sin clave usa Claude y, si tampoco hay, reglas |
| Correo | `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO`, `EMAIL_INTERNO`, `RESEND_WEBHOOK_SECRET`, `EMAIL_PROVIDER` (`make` fuerza el respaldo), `MAKE_WEBHOOK_URL` |
| Tareas programadas | `CRON_SECRET` (mínimo 16 caracteres). Sin ella las tareas no se ejecutan |
| Alertas de errores | `ALERTAS_EMAIL`, `APP_URL` |
| Tiendas en línea | `CHANNEL_SECRETS_KEY`: cifra las credenciales. Sin ella se usa `AUTH_SECRET` |
| Factura electrónica | `EINVOICE_PROVIDER` (`http` para producción), `EINVOICE_API_URL`, `EINVOICE_API_TOKEN` |
| Siigo | `SIIGO_USERNAME`, `SIIGO_ACCESS_KEY`, `SIIGO_PARTNER_ID`, `SIIGO_JOURNAL_DOCUMENT_ID`, `SIIGO_API_URL` |
| Alegra | `ALEGRA_USER`, `ALEGRA_TOKEN`, `ALEGRA_API_URL` |
| Mapa y rutas | `ORS_API_KEY` (rutas con tiempos reales), `GEOCODER=off` (desactiva Nominatim) |
| Power BI | `BI_READONLY_TOKEN` (mínimo 24 caracteres) |
| Datos de demostración | `DEMO_USERS_PASSWORD`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `NEXT_PUBLIC_SHOW_DEMO_ACCOUNTS`, `NEXT_PUBLIC_DEMO_PASSWORD` |
| Build | `OMITIR_VERIFICACION_ESQUEMA=1` (solo emergencias), `ESQUEMA_ESTRICTO=1` |

</details>

## Cómo funciona

### Flujo de venta

1. **Catálogo** (`/catalogo`): el cliente filtra por marca, línea y año, y agrega hasta 10 referencias a su cotización, con máximo 50 unidades por referencia.
2. **Solicitud** (`/solicitar`): deja sus datos y autoriza su tratamiento (Ley 1581).
3. **Respuesta automática**: lo que tiene existencias se cotiza al instante, con descuento por segmento, oferta vigente y margen mínimo, y se envía por correo.
4. **Bandeja del asesor**: lo que no tiene existencias llega al asesor. La IA propone la urgencia y un borrador, y nada se envía hasta que el asesor lo revisa y lo confirma.
5. **Cierre**: la cotización ganada crea el pedido y reserva el stock; la perdida exige un motivo.
6. **Pedido**: se registran pagos, despacho, entrega y factura electrónica, y la contabilidad recibe los asientos.

El precio siempre sale del catálogo en el servidor. Los descuentos no pueden bajar del margen mínimo (20 % por defecto) y solo Gerencia cambia precios de lista. Cada cambio queda en auditoría.

### Inventario, compras y crédito

- **Varias bodegas**, con reservas, traslados, conteos y despachos por bodega. El total del producto siempre es la suma de sus bodegas.
- **Costo promedio ponderado**: se recalcula en cada recepción, y cada venta guarda el costo con que salió.
- **Reorden**: sugiere qué comprar cuando lo disponible más lo pedido llega al mínimo, y arma la orden por proveedor.
- **Crédito**: al vender a un cliente en mora o por encima de su cupo, el sistema avisa y pide confirmar.
- **Ventas simultáneas**: las reservas, los pagos y los consecutivos son atómicos, de modo que dos personas no pueden vender la misma unidad.

### Contabilidad y factura electrónica

Las facturas, los pagos, las notas crédito, las compras y los ajustes de inventario generan sus asientos solos y sin duplicados. Incluye IVA, retenciones, balance de prueba, estado de resultados, balance general, auxiliares, exportación CSV y cierres. Detalle, normativa y límites en [docs/contabilidad.md](docs/contabilidad.md).

### Tiendas en línea

Se conectan en **Configuración › Canales de venta** y se operan en **Ventas y Pedidos › Canales**. Los pedidos de Shopify y WooCommerce entran por avisos firmados (HMAC-SHA256), crean el cliente y el pedido, y reservan el stock. El sistema publica existencias y precios en la tienda y concilia cada hora lo que no haya llegado.

Límites actuales: el costo del envío queda como nota y no se suma al total, y cancelar un pedido aquí no lo cancela en la tienda.

### Varias empresas

Cada empresa aprobada tiene su propio **esquema de PostgreSQL**, por lo que sus datos quedan separados de los demás. Las credenciales de DIAN, Siigo, Alegra y Power BI definidas en el servidor pertenecen solo a la empresa principal.

1. La empresa se registra en `/registro-empresa`. Una empresa carga RUT, Cámara de Comercio (máximo 30 días) y cédula; una tienda en línea de persona natural, solo el RUT.
2. La solicitud queda en revisión y nadie puede ingresar todavía.
3. El administrador de la empresa principal la aprueba, pide correcciones o la rechaza en **Usuarios y Roles › Empresas**, y define sus módulos.

![Registro de empresas](docs/imagenes/registro.png)

Los visitantes ven el catálogo de cada empresa en `/e/<empresa>/catalogo`. Detalle en [docs/multiempresa.md](docs/multiempresa.md).

### Marketing, logística e indicadores

- **Marketing**: retorno por campaña con alerta de ROAS bajo, segmentación RFM, ofertas, recordatorios A/B y correos con baja de un clic. Ver [docs/marketing.md](docs/marketing.md) y [docs/email-marketing.md](docs/email-marketing.md).
- **Mapa y rutas**: ubica las entregas y ordena la ruta según franjas y capacidad del vehículo. Ver [docs/logistica-mapa.md](docs/logistica-mapa.md).
- **Indicadores**: 9 KPI con línea base, meta editable y semáforo. Power BI los lee en `/api/indicadores`. Ver [docs/powerbi.md](docs/powerbi.md).

### Tareas programadas

Se ejecutan en Vercel, en hora de Colombia, y exigen `CRON_SECRET`.

| Tarea | Frecuencia | Qué hace |
|---|---|---|
| `recordatorios-cotizacion` | Cada hora, de 7 a. m. a 8 p. m. | Envía los recordatorios de cotización |
| `alertas-roas` | Diaria, 8 a. m. | Avisa las campañas bajo el umbral |
| `monitoreo-errores` | Cada hora | Avisa errores nuevos del servidor |
| `canales-conciliacion` | Cada hora, de 6 a. m. a 9 p. m. | Trae pedidos pendientes y publica stock |

## Seguridad y privacidad

- **Permisos en el servidor**: cada ruta interna valida sesión y permiso. El administrador ajusta los permisos por rol en **Usuarios y Roles**; los roles Administrador y Cliente son fijos.
- **Límites de intentos** en el ingreso (por cuenta y por IP), el registro, las solicitudes públicas y la IA.
- **Cabeceras HTTP**: CSP, HSTS, X-Frame-Options y otras en `next.config.js`.
- **Secretos**: gitleaks revisa todo el historial en cada push. Las credenciales de las tiendas se guardan cifradas con AES-256-GCM.
- **Auditoría** con usuario, acción y fecha de cada cambio relevante.
- **Ley 1581 de 2012**: política pública, registro de autorizaciones por finalidad, revocatorias y solicitudes de los titulares con plazos en días hábiles de Colombia.
- **IA**: la bandeja del asesor no envía al modelo el nombre, el teléfono ni el correo del cliente.

Detalle y evidencias en [docs/seguridad.md](docs/seguridad.md).

## Pruebas

```bash
yarn test             # Reglas de negocio (Vitest)
npx tsc --noEmit      # Tipos
```

Las pruebas de concurrencia, contabilidad y multiempresa necesitan un PostgreSQL **desechable** indicado en `TEST_DATABASE_URL`. Para las pruebas de punta a punta:

```bash
export E2E_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/cs360_e2e
yarn e2e:preparar     # Borra y recrea esa base local
DATABASE_URL=$E2E_DATABASE_URL DIRECT_URL=$E2E_DATABASE_URL yarn build
yarn e2e
```

GitHub Actions ejecuta tipos, pruebas, build y punta a punta en cada push, siempre sobre una base desechable y nunca contra Supabase. Detalle en [docs/pruebas-e2e.md](docs/pruebas-e2e.md).

## Despliegue y migraciones

Vercel despliega la rama `main`. El comando `yarn build` genera el cliente de Prisma, **compara el esquema con la base real** y compila. Si falta una migración, el build falla y producción sigue con la versión anterior.

> [!WARNING]
> No ejecute `prisma db push`, `prisma migrate reset` ni la carga inicial contra producción.

Para cambiar la base de datos:

1. Edite `prisma/schema.prisma` y escriba el SQL en `docs/migraciones/`.
2. Ejecute `node scripts/generar-ddl-empresa.mjs` para que las empresas nuevas nazcan con el cambio.
3. Aplique el SQL en Supabase (esquema `public`).
4. Aplíquelo en las empresas existentes: `node scripts/migrar-empresas.mjs docs/migraciones/<archivo>.sql` simula, y con `--aplicar` escribe.
5. Fusione el pull request.

## Operación: monitoreo y respaldos

- **Errores**: se registran sin datos personales, con aviso por correo y en la campana. Se consultan en **Configuración › Monitoreo y respaldos**.
- **Disponibilidad**: GitHub Actions consulta `/api/salud` cada 2 horas.
- **Respaldo diario**: a las 2 a. m. copia Supabase, restaura la copia en una base desechable y compara los datos. Requiere el secreto `SUPABASE_RESPALDO_URL` en GitHub. El plan Free de Supabase no ofrece respaldos descargables, así que este es el único automático.

Respaldo y restauración manuales:

```bash
scripts/respaldo.sh      # Crea respaldos/carsystem360-AAAAMMDD-HHMMSS.dump y su .sha256
scripts/restaurar.sh respaldos/<archivo>.dump "postgresql://usuario:clave@host:5432/base_de_prueba"
```

Use la conexión de sesión de Supabase (puerto 5432) y `pg_dump` 17 o superior. La restauración verifica la integridad, pide confirmar el nombre de la base y se niega a escribir en Supabase salvo con `PERMITIR_PRODUCCION=si`. Los respaldos contienen datos personales: guárdelos fuera del repositorio.

Guía completa en [docs/monitoreo-respaldos.md](docs/monitoreo-respaldos.md).

## Prueba paso a paso por rol

Hay un usuario de prueba por rol, con el correo `<rol>@carsystem.com`. En la copia local la clave está en `.env` como `DEMO_USERS_PASSWORD`; las de producción se entregan solo en el formulario docente.

| Rol | Qué probar |
|---|---|
| Visitante (sin sesión) | `/catalogo`: agregar varios repuestos y **Cotizar todo**. Con existencias recibe el precio al instante; sin ellas, el aviso de que un asesor responde |
| Asesor (`asesor@`) | **Atención › Bandeja del asesor**: revisar el borrador de la IA, editarlo y enviarlo |
| Coordinación (`coordinacion@`) | **Cotizaciones › Cerrar** como ganada o perdida. **Pedidos › Facturas electrónicas** (requiere emisor y resolución configurados) |
| Gerencia (`gerencia@`) | **Inteligencia de Negocios › Indicadores** y cambio de una meta. **Catálogo**: cambiar un precio. **Pedidos › Cartera y crédito** |
| Bodega (`bodega@`) | **Inventario**: registrar un movimiento, un traslado y un conteo. **Pedidos**: despachar |
| Logística (`logistica@`) | **Entregas y Logística › Mapa y rutas**: programar una entrega y optimizar la ruta |
| Marketing (`marketing@`) | **Marketing y Campañas**: ROAS, recordatorios A/B y e-mail marketing |
| Administración (`admin@`) | **Compras › Reorden**, **Contabilidad**, **Usuarios y Roles › Empresas** y **Configuración › Monitoreo y respaldos** |
| Empresa nueva | `/registro-empresa`: registrar una tienda, aprobarla como administrador e ingresar con ella |

## Documentación

| Tema | Archivo |
|---|---|
| Contabilidad, DIAN, Siigo y Alegra | [docs/contabilidad.md](docs/contabilidad.md) |
| Multiempresa | [docs/multiempresa.md](docs/multiempresa.md) |
| Seguridad y evidencias | [docs/seguridad.md](docs/seguridad.md), [docs/evidencias/](docs/evidencias/) |
| Monitoreo y respaldos | [docs/monitoreo-respaldos.md](docs/monitoreo-respaldos.md) |
| Pruebas y verificación de esquema | [docs/pruebas-e2e.md](docs/pruebas-e2e.md) |
| Correo con Resend | [docs/correo-resend.md](docs/correo-resend.md) |
| Marketing y e-mail marketing | [docs/marketing.md](docs/marketing.md), [docs/email-marketing.md](docs/email-marketing.md) |
| Mapa y rutas | [docs/logistica-mapa.md](docs/logistica-mapa.md) |
| Power BI | [docs/powerbi.md](docs/powerbi.md) |
| Instrucciones de la IA | [docs/ia/instrucciones-v1.md](docs/ia/instrucciones-v1.md) |
| Respaldo con Make | [docs/make-cotizacion.md](docs/make-cotizacion.md) |
| Guía visual | [STYLE_GUIDE.md](STYLE_GUIDE.md) |

**Entrega académica (mesa A09):** [despliegue](docs/despliegue.docx), [negocio](docs/negocio.docx), [nota de IA](docs/nota-ia.docx), [aportes](docs/aportes.docx) e [integrantes](integrantes.txt).

## Historial de versiones

| Fecha | Cambio | PR |
|---|---|---|
| 2026-12-21 | Refuerzo de seguridad: permisos, separación entre empresas, tiendas conectadas e ingreso | [#24](https://github.com/fyepesa/carsystem360/pull/24) |
| 2026-12-21 | Carga más rápida: 61 % menos tiempo en 18 páginas, medido en un entorno local que simula la latencia de producción | [#23](https://github.com/fyepesa/carsystem360/pull/23) |
| 2026-12-17 | Monitoreo de errores con alertas y flujo de respaldo diario con simulacro de restauración | [#19](https://github.com/fyepesa/carsystem360/pull/19) |
| 2026-12-17 | Multiempresa: registro con documentos, aprobación y datos separados por empresa | [#22](https://github.com/fyepesa/carsystem360/pull/22) |
| 2026-12-17 | Canales de venta: Shopify y WooCommerce | [#21](https://github.com/fyepesa/carsystem360/pull/21) |
| 2026-12-11 | Ley 1581: política, autorizaciones y solicitudes de titulares | [#20](https://github.com/fyepesa/carsystem360/pull/20) |
| 2026-12-11 | Pruebas de punta a punta y freno a migraciones pendientes | [#18](https://github.com/fyepesa/carsystem360/pull/18) |
| 2026-12-11 | Multibodega y costo promedio ponderado | [#17](https://github.com/fyepesa/carsystem360/pull/17) |
| 2026-12-11 | Contabilidad propia, factura electrónica y cuentas por pagar | [#16](https://github.com/fyepesa/carsystem360/pull/16) |
| 2026-12-10 | Stock, compras y pagos seguros ante concurrencia; cabeceras, costo por venta, reorden y crédito | [#14](https://github.com/fyepesa/carsystem360/pull/14), [#15](https://github.com/fyepesa/carsystem360/pull/15) |
| 2026-12-03 | Correo con Resend y tareas programadas en Vercel | [#12](https://github.com/fyepesa/carsystem360/pull/12), [#13](https://github.com/fyepesa/carsystem360/pull/13) |
| 2026-12-03 | E-mail marketing y bandeja del asesor en Atención | [#11](https://github.com/fyepesa/carsystem360/pull/11) |
| 2026-12-02 | Cotización de varios productos, permisos editables, y mapa y rutas | [#8](https://github.com/fyepesa/carsystem360/pull/8), [#9](https://github.com/fyepesa/carsystem360/pull/9), [#10](https://github.com/fyepesa/carsystem360/pull/10) |
| 2026-12-02 | MVP: catálogo, respuesta automática, bandeja con IA, 9 indicadores, seguridad, marketing y documentos de entrega | [#1](https://github.com/fyepesa/carsystem360/pull/1) a [#7](https://github.com/fyepesa/carsystem360/pull/7) |
