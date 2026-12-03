# Correo con Resend (reemplazo de Make)

Desde esta versión los correos salen directamente desde el código por [Resend](https://resend.com), sin escenarios de Make:

| Evento | Destinatario | Plantilla (`lib/email-templates.ts`) |
|---|---|---|
| `cotizacion.automatica` | Cliente | `cotizacionEmail`: detalle por producto, totales, oferta, vigencia y referencias pendientes |
| `respuesta.asesor` | Cliente | `respuestaAsesorEmail`: el texto confirmado por el asesor en la bandeja |
| `recordatorio.cotizacion` | Cliente con autorización de seguimiento | `recordatorioEmail`: con enlace de baja y baja de un clic |
| `email.promocion` | Cliente con autorización de promociones | `renderPromoEmail` (ya existía), con baja de un clic |
| `solicitud.sin_existencias` | Asesores (`correo.asesores`) | `avisoInternoEmail` |
| `marketing.roas_bajo` | Marketing (`correo.marketing`) | `avisoInternoEmail` |

Todo pasa por una sola función, `deliverEmail` (`lib/email.ts`):

- **Con `RESEND_API_KEY`**: envía por Resend y registra el intento en `IntegrationEvent` (`provider = 'resend'`, con el id del mensaje).
- **Sin `RESEND_API_KEY`** (o con `EMAIL_PROVIDER=make`): manda el mismo evento de siempre al webhook de Make. Los escenarios actuales siguen funcionando sin cambios, así que se puede volver atrás quitando la variable.

Las reglas que ya existían se conservan: autorización por finalidad (Ley 1581), enlace de baja firmado, máximo 2 recordatorios por cotización, límite diario y tope de 200 por envío.

## Paso 1. Crear la cuenta y la API key

1. Entre a [resend.com/signup](https://resend.com/signup) y cree la cuenta con el correo del negocio (ese correo es el único que recibe mientras se use el remitente de prueba).
2. En el menú **API Keys** pulse **Create API Key**. Nombre: `carsystem360-produccion`. Permiso: **Sending access**. Dominio: *All domains*.
3. Copie la clave (empieza por `re_`). Resend solo la muestra una vez. **No la pegue en el chat ni en el código.**

## Paso 2. Agregar las variables en Vercel

En [vercel.com](https://vercel.com) → proyecto **carsystem360** → **Settings** → **Environment Variables**, agregue para *Production* (y *Preview* si quiere probar en las vistas previas), marcando **Sensitive**:

| Variable | Valor |
|---|---|
| `RESEND_API_KEY` | La clave `re_…` del paso 1 |
| `CRON_SECRET` | Una cadena aleatoria de 32 caracteres o más (por ejemplo, la salida de `openssl rand -hex 24`) |
| `EMAIL_REPLY_TO` | Opcional: el correo donde quiere recibir las respuestas de los clientes |

Luego vaya a **Deployments**, abra el último de producción y pulse **Redeploy**: las variables nuevas solo aplican a despliegues nuevos.

Verificación: en **Marketing y campañas → E-mail marketing**, el recuadro «Envío de correos del sistema» debe decir *Resend, remitente de prueba*. Use **Enviar prueba**: le llegará a usted si su usuario del sistema tiene el mismo correo de la cuenta de Resend.

## Paso 3. Correos del equipo

En la misma pestaña, botones **Correos de marketing** (alertas de ROAS) y **Correos de asesores** (solicitudes sin existencias). Se aceptan varios separados por coma. Si no se configuran, se usa la variable `EMAIL_INTERNO`.

## Paso 4. Webhook de entregas y rebotes

1. En Resend, menú **Webhooks** → **Add Webhook**.
2. URL: `https://carsystem360.vercel.app/api/publico/resend`
3. Eventos: `email.delivered`, `email.bounced`, `email.complained`, `email.delivery_delayed`, `email.failed` y `email.suppressed`.
4. Copie el **Signing Secret** (empieza por `whsec_`) y agréguelo en Vercel como `RESEND_WEBHOOK_SECRET` (Sensitive). Redespliegue.

Qué hace el sistema con cada evento:

- Lo guarda en `IntegrationEvent` (`provider = 'email'`, `eventType` `email.entregado`, `email.rebotado`, `email.queja`, …) con la misma referencia del envío (`CMP-…`, `COT-…`).
- En **E-mail marketing → Envíos y resultados** los rebotes y quejas aparecen por envío, y los entregados descuentan los rebotes.
- Si un cliente marca como spam una promoción o un recordatorio, se le retira esa autorización (queda en auditoría como `BAJA_PROMOCIONES` o `BAJA_SEGUIMIENTO`).
- La firma se verifica (Svix, tolerancia de 5 minutos) y los reintentos de Resend se registran una sola vez.

## Paso 5. Dominio propio (necesario para escribirle a clientes)

Con el remitente de prueba `onboarding@resend.dev`, **Resend solo entrega al correo dueño de la cuenta**: las cotizaciones y recordatorios a clientes devuelven error 403 y quedan registrados como `ERROR`. Para enviar a cualquier cliente hace falta un dominio propio. `carsystem360.vercel.app` no sirve porque sus DNS son de Vercel.

1. Compre un dominio (por ejemplo, `carsystem360.co` o `.com`) en Vercel (**Domains**) o en otro registrador.
2. En Resend → **Domains** → **Add Domain**, escriba un subdominio de envío, por ejemplo `envios.tudominio.com` (así la reputación del correo no afecta al dominio principal). Región: la que ofrezca más cercana.
3. Resend muestra los registros DNS (DKIM tipo TXT, SPF tipo MX y TXT, y DMARC opcional recomendado). Créelos en el panel DNS del dominio. Si el dominio está en Vercel: **Domains** → el dominio → **DNS Records** → **Add**.
4. Pulse **Verify DNS Records** en Resend. Suele tardar de minutos a unas horas.
5. En Vercel agregue `EMAIL_FROM` = `Carsystem 360 <ventas@envios.tudominio.com>` y redespliegue.

Mientras no tenga dominio, puede dejar los correos a clientes en Make con `EMAIL_PROVIDER=make` (todo vuelve a Make, incluidas las alertas internas), o dejar Resend activo solo para probar con su propio correo.

## Tareas programadas (Vercel Schedules)

`vercel.json` declara dos tareas en horario de Colombia:

| Tarea | Cuándo | Ruta |
|---|---|---|
| `recordatorios-cotizacion` | Cada hora, de 7 a. m. a 8 p. m. | `GET /api/marketing/recordatorios` |
| `alertas-roas` | Todos los días a las 8 a. m. | `GET /api/marketing/alertas` |

Vercel envía la cabecera `Authorization: Bearer <CRON_SECRET>`; sin `CRON_SECRET` las rutas responden 401 y no hacen nada. En el plan Hobby las tareas pueden correr hasta 15 minutos después de la hora (jitter). Se ven en Vercel → proyecto → **Schedules**, con historial y botón **Run Schedule**. Los recordatorios también se siguen enviando al llegar una solicitud nueva y con el botón del módulo.

Cuando todo funcione con Resend, desactive el escenario de Make para no enviar correos dobles (el sistema ya no le manda eventos mientras exista `RESEND_API_KEY`, así que solo queda inactivo).

## Límites del plan gratuito de Resend (revisados el 2026-12-03)

| Límite | Valor |
|---|---|
| Correos | 3.000 al mes y 100 al día (cada destinatario cuenta; el día se reinicia a medianoche UTC, 7 p. m. en Colombia) |
| Ritmo | 10 solicitudes por segundo por cuenta (el envío masivo va de a 4 con pausas) |
| Dominios / webhooks | 3 dominios, 1 webhook |
| Reputación | Rebotes por debajo del 4 % y quejas por debajo del 0,08 %, o Resend puede pausar el envío |

Con Resend, el límite diario de E-mail marketing cuenta **todos** los correos del día más una reserva para cotizaciones y respuestas (`email.reserva_transaccional`, 20 por defecto), para que una promoción no deje sin cupo a los correos transaccionales.

Fuentes: [precios de Resend](https://resend.com/pricing), [cuotas y límites](https://resend.com/docs/knowledge-base/account-quotas-and-limits), [verificación de webhooks](https://resend.com/docs/webhooks/verify-webhooks-requests), [Vercel Schedules](https://vercel.com/docs/schedules).
