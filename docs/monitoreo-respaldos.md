# Monitoreo de errores y respaldos verificados

Todo usa servicios que el proyecto ya tiene (Vercel, Supabase, Resend y GitHub Actions); no hay cuentas nuevas.

## 1. Errores del servidor

| Pieza | Qué hace |
|---|---|
| `instrumentation.ts` (`onRequestError`) | Captura los errores **no controlados** de páginas, componentes de servidor, rutas API y acciones. |
| `serverError()` en `lib/api.ts` | Captura los errores **controlados** de las ~70 rutas API (las que responden 500). |
| `lib/monitoreo.ts` → `registrarError` | Los guarda en la bitácora (`AuditLog`, entidad `ErrorServidor`) con origen, ruta, método, digest y versión. El mensaje pasa por `sanitizarMensaje`: sin cadenas de conexión, tokens, claves de API, correos, teléfonos ni documentos (Ley 1581). Máximo 30 por minuto. Se conservan 30 días. |
| Schedule `monitoreo-errores` (`vercel.json`, minuto 5 de cada hora) → `GET /api/monitoreo/revisar` | Si hubo errores desde el último aviso: **correo** (Resend) con los grupos más frecuentes y **aviso en la campana** de los administradores. Un aviso por hora como máximo. |
| Configuración → **Monitoreo y respaldos** | Errores de 24 h agrupados, total de 7 días, último aviso, destinatarios y estado del respaldo. Botón «Revisar y avisar ahora» (permiso `settings.manage`). |

**Destinatarios:** parámetro del sistema `correo.alertas` (Configuración → Nuevo parámetro); si no existe, `ALERTAS_EMAIL` y luego `EMAIL_INTERNO` de Vercel. Mientras Resend use el remitente de prueba solo llega al correo dueño de la cuenta de Resend.

## 2. Disponibilidad

`GET /api/salud` (público, sin datos): 200 si la base responde en 5 s, 503 si no. El flujo **Disponibilidad** de GitHub Actions lo consulta cada 2 horas con 3 intentos; si falla, GitHub envía un correo al dueño del repositorio. De paso evita que Supabase Free pause la base por inactividad.

## 3. Respaldo diario y simulacro de restauración

El plan Free de Supabase **no** ofrece respaldos descargables ni restauración a un punto en el tiempo, así que el respaldo propio es el único.

El flujo **Respaldo diario** (2:00 a. m. Colombia) ejecuta `scripts/simulacro-restauracion.sh`:

1. Cuenta las filas de cada tabla en Supabase (sesión en solo lectura).
2. `pg_dump` 17 del esquema `public` con SHA-256 (`scripts/respaldo.sh`).
3. Vuelve a contar (por si hubo escrituras durante el respaldo).
4. Restaura en un PostgreSQL 17 **desechable** del runner (`scripts/restaurar.sh`, que se niega a escribir en Supabase).
5. Compara tabla por tabla (idéntico, o dentro del rango antes/después) y la estructura: tablas, llaves primarias y foráneas, únicos, índices y enums.

El resumen queda en la pestaña *Summary* de la ejecución. Con `RESPALDO_CLAVE` el `.dump` se cifra con AES-256 y se guarda 7 días como artefacto. Con `APP_URL` y `CRON_SECRET` el resultado aparece en Configuración → Monitoreo, y un fallo envía correo y aviso en la campana.

### Secretos de GitHub (Settings → Secrets and variables → Actions)

| Secreto | Obligatorio | Valor |
|---|---|---|
| `SUPABASE_RESPALDO_URL` | Sí | Supabase → Connect → **Session pooler** (puerto 5432), con la contraseña de la base. |
| `RESPALDO_CLAVE` | Recomendado | Frase larga para cifrar el respaldo. Guárdela en un gestor de contraseñas: sin ella el respaldo no se puede abrir. |
| `APP_URL` | Opcional | `https://carsystem360.vercel.app` |
| `CRON_SECRET` | Opcional | El mismo valor de `CRON_SECRET` en Vercel. |

### Restaurar un respaldo real

```bash
# 1. Descargar el artefacto «respaldo-<id>» de la ejecución y descifrarlo
gpg --decrypt carsystem360-AAAAMMDD-HHMMSS.dump.gpg > carsystem360-AAAAMMDD-HHMMSS.dump
# 2. Probar primero en una base local o en un proyecto Supabase nuevo
scripts/restaurar.sh carsystem360-AAAAMMDD-HHMMSS.dump postgresql://postgres:postgres@localhost:5432/prueba
# 3. Solo en una emergencia, sobre producción (pide escribir el nombre de la base)
PERMITIR_PRODUCCION=si scripts/restaurar.sh carsystem360-AAAAMMDD-HHMMSS.dump "<cadena de sesión de Supabase>"
```

Objetivos: pérdida máxima de datos (RPO) 24 h; tiempo de restauración (RTO) menor a 30 min para la base actual.

## Consumo de GitHub Actions (repositorio privado, 2.000 min/mes gratis)

Disponibilidad ≈ 360 min/mes (12 ejecuciones diarias de ~1 min) y respaldo ≈ 90 min/mes. Si se necesita vigilar cada 5 minutos, conviene un monitor externo gratuito (por ejemplo UptimeRobot) sobre `/api/salud`, en lugar de subir la frecuencia aquí.
