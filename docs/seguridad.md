# Seguridad y ejecución (componente 7)

Ocho controles de la guía, dónde están en el código y cuál es la evidencia. Las capturas van en `docs/evidencias/` con el nombre indicado.

| # | Control | Cómo se cumple | Evidencia |
|---|---------|----------------|-----------|
| 1 | Autenticación con hash | Contraseñas con bcrypt (10 rondas) en `auth.ts` y `app/api/signup`. Inicio de sesión limitado dentro de `authorize` (cubre el formulario y `/api/auth/login`): 10 intentos por minuto por IP y 10 fallos cada 15 minutos por cuenta, contados en `AuditLog` (iguales en todas las instancias) | `control1-hash.png`: columna `password` de la tabla `User` en Supabase (se ve `$2a$10$…`, nunca la clave). `limites-peticiones.txt` |
| 2 | Rol verificado en la API; solo gerencia cambia precios | `apiGuard(permiso)` en cada ruta (`lib/authz.ts`, permisos en `lib/rbac.ts`). Precio solo con `catalog.price` (GERENCIA). La cotización siempre toma el precio del catálogo y respeta el margen mínimo | `control2-precio-403.png`: el asesor intenta cambiar un precio y recibe 403. Pruebas `yarn test` |
| 3 | Validación y consultas parametrizadas | Toda entrada pasa por zod; Prisma genera SQL parametrizado (no hay SQL armado con texto del usuario) | `control3-inyeccion-sql.md`: tres intentos de inyección en el catálogo y uno en el formulario, sin efecto |
| 4 | Claves en variables de entorno | `.env` en `.gitignore`; claves en Vercel (sensibles). Revisión del historial con gitleaks en cada push (`.github/workflows/secretos.yml`) | `control4-gitleaks.png`: ejecución en verde en GitHub → Actions → «Revisión de secretos», y su artefacto `gitleaks-reporte` |
| 5 | Solo datos del caso | La base se cargó solo con los 9 CSV del expediente. A la IA se envía el expediente mínimo de la solicitud, sin nombre, teléfono ni correo (`lib/ai-inbox-rules.ts`, `redactPersonalData`) | `control5-ia-expediente.png`: detalle de una clasificación en la bandeja |
| 6 | Usuario y hora de cada cambio | `AuditLog` con usuario, acción, entidad y fecha en cambios de precio, metas, cierres, respuestas y consultas a la IA | `control6-auditoria.png`: Configuración y Auditoría filtrada por entidad |
| 7 | Respaldo y restauración | `scripts/respaldo.sh` (pg_dump + SHA-256) y `scripts/restaurar.sh` (verifica integridad, pide confirmación, no escribe en Supabase por defecto). Desde 2026-12-11, respaldo diario automático con simulacro de restauración en GitHub Actions (`docs/monitoreo-respaldos.md`) | `control7-respaldo-restauracion.txt`: respaldo y restauración en base de prueba con 44 tablas y 1.199 filas idénticas |
| 8 | Clave de IA solo en la API y el asesor confirma | `GEMINI_API_KEY` y `ANTHROPIC_API_KEY` solo en el servidor. La IA propone urgencia y borrador; nada sale sin que el asesor lo revise y pulse Enviar. Límite: 20 análisis por minuto en la bandeja; 15 por minuto y 150 por día en el asistente | `control8-confirmacion.png`: borrador en la bandeja antes de enviar |

## Al publicar

| Requisito | Estado | Evidencia |
|-----------|--------|-----------|
| HTTPS | Vercel sirve solo HTTPS | `publicar-https.png` (candado en carsystem360.vercel.app) |
| Base sin exponer | Supabase con RLS en las 69 tablas (verificado el 2026-12-22); la app entra con la cadena del servidor, nunca desde el navegador | `publicar-rls.png` (Supabase → Table Editor, RLS activo) |
| 2FA en GitHub, Vercel y Supabase | Lo activa cada titular de cuenta | `2fa-github.png`, `2fa-vercel.png`, `2fa-supabase.png` |
| Alerta de presupuesto de la IA | Límite de gasto en la consola de Anthropic; en Google, alerta de presupuesto de Cloud Billing si el proyecto de AI Studio tiene facturación (en el plan gratuito no hay cobro) | `presupuesto-ia.png` |
| Un comando para arrancar | `./iniciar.sh` o `iniciar.bat` | `arranque-copia-limpia.txt` |

## Límites de peticiones

Ver `docs/evidencias/limites-peticiones.txt`. Hay dos niveles:

- **En memoria por instancia** (catálogo público, clics, baja, IA, indicadores): frenan ráfagas sin tocar la base.
- **Compartido entre instancias** (`sharedRateLimit` en `lib/rate-limit.ts`) para las rutas públicas que escriben: solicitud pública (5 cada 10 min por IP), registro (5 por hora por IP) y solicitudes del portal (10 por hora por cliente). El conteo vive en `AuditLog` (entity `Limite`) con una huella SHA-256 de la clave, nunca la IP en claro. El login ya usaba el mismo método por cuenta (`lib/login-guard.ts`).

Si el tráfico crece, el siguiente paso son las reglas de límite del firewall de Vercel o un almacén como Upstash Redis.

## Cabeceras HTTP (next.config.js)

Todas las respuestas llevan Content-Security-Policy (solo recursos propios, mosaicos de OpenStreetMap y la barra de Vercel; `frame-ancestors 'none'`, `object-src 'none'`), Strict-Transport-Security (2 años), X-Frame-Options DENY, X-Content-Type-Options nosniff, Referrer-Policy, Permissions-Policy (sin cámara, micrófono, ubicación ni pagos) y Cross-Origin-Opener-Policy. Las rutas `/api/*` responden con `Cache-Control: no-store`. `script-src` conserva `'unsafe-inline'` porque Next.js hidrata con scripts en línea; pasar a nonces obligaría a renderizar todas las páginas en cada visita.

## Permisos en la API

Las 63 rutas de `app/api` se revisaron el 2026-12-11: todas las internas validan sesión y permiso en el servidor con `apiGuard(permiso)`; las públicas (`/api/publico/*`, registro, login) tienen límite de peticiones; el webhook de Resend verifica la firma Svix y las tareas programadas exigen `CRON_SECRET`. Los datos por rol (asesor solo con su cartera) se filtran con `lib/scope.ts`.

## Dependencias y build

- `typescript.ignoreBuildErrors` se eliminó: un error de tipos detiene el build y no llega a producción. CI corre `tsc`, las pruebas y la concurrencia en cada push.
- Se retiraron 27 paquetes sin uso (AWS S3, Azure Blob, Plotly, jsonwebtoken, Chart.js, Mapbox, formik, yup, SWR, React Query, etc.).
- `yarn audit` (2026-12-11): 0 vulnerabilidades, tras actualizar webpack 5.113.0, csv 6.6.4, Vitest 4.1.12 y typescript-eslint 8.75.0.
- Asesor de seguridad de Supabase: solo el aviso informativo «RLS activo sin políticas» en las 44 tablas, que es lo esperado: nadie entra por la API pública de Supabase; la aplicación usa la cadena del servidor.

## Revisión del 2026-12-22

Se revisaron las rutas de `app/api`, la separación entre empresas, las páginas públicas, las integraciones, las dependencias (`yarn audit`: 0 vulnerabilidades) y la base en Supabase (RLS activo en las 69 tablas, sin funciones `SECURITY DEFINER`). Correcciones, cubiertas en parte por `tests/seguridad.test.ts`:

| Tema | Regla vigente | Dónde |
|------|---------------|-------|
| Solicitud pública | Conocer el teléfono de un cliente no permite cambiar su correo | `matchPublicCustomer` en `lib/request-rules.ts` |
| Alcance del asesor | Pagos, PQR y habeas data solo de su cartera | `lib/scope.ts` |
| Cuentas de administrador | Solo un Administrador crea, activa o desactiva administradores | `app/api/usuarios` |
| Separación entre empresas | Las claves de integraciones del servidor y la clave de Power BI pertenecen solo a la empresa principal | `integrationEnv` en `lib/plataforma/tenancy.ts`, `app/api/indicadores` |
| Tiendas conectadas | No se admiten direcciones IP, nombres internos ni redirecciones; cambiar el dominio exige volver a escribir las credenciales | `lib/canales/red.ts`, `lib/canales/reglas.ts` |
| Inicio de sesión | Además del límite por cuenta: 30 fallos cada 15 minutos por IP, compartidos entre instancias; el tiempo de respuesta no revela si la cuenta existe; `/api/auth/login` solo acepta JSON | `lib/login-guard.ts`, `auth.ts` |
| Contraseñas | Enlace de un solo uso: en la base solo queda su huella SHA-256 y en la dirección viaja después de `#`, que el servidor no registra. La recuperación responde igual exista o no la cuenta. Cambiar la contraseña cierra las sesiones abiertas (las iniciadas antes de este control vencen solas a las 8 horas) | `lib/clave.ts`, `getUserState` en `lib/authz.ts` |
| Cuentas de demostración | Con el panel de demostración activo no cambian de contraseña, correo ni rol, y desde ellas no se restablece la contraseña ni se cambia el correo de un Administrador | `lib/demo.ts` |
| Límites de peticiones | Se cuentan en la base principal: cambiar de empresa no los reinicia | `lib/rate-limit.ts` |

Una clave nueva de integración que se lea de variables de entorno debe pasar por `integrationEnv()`; de lo contrario, otras empresas la usarían.

La migración `docs/migraciones/2026-12-22-permisos-api-supabase.sql` retira los permisos de los roles públicos de Supabase (`anon`, `authenticated`), que la aplicación no usa. Es una segunda barrera por si algún día se desactiva RLS en una tabla. Se aplica por aparte, con autorización.
