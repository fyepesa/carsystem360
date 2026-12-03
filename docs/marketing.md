# Relacionamiento (fase 5): todo dentro de Marketing y Campañas

`/admin/marketing` tiene cinco pestañas. No hay páginas ni entradas de menú aparte.

| Pestaña | Qué hace | Quién |
|---|---|---|
| Campañas y ROAS | ROAS, costo por venta y tasa de cierre por campaña (línea base del expediente + lo medido con `?c=`), embudo alcance → clics → contactos → cotizaciones → ventas, escenario con 20 % menos de inversión (parejo y desde la de peor ROAS), umbral de ROAS y alerta a Make | Ver: `marketing.view`. Umbral, alertas y campañas: `marketing.manage` |
| Cartera RFM | Recencia, frecuencia y valor por cliente (terciles 1 a 3), cinco segmentos con su valor y acción sugerida | Solo gerencia (`marketing.rfm`; ni siquiera ADMIN) |
| Precios y oferta | Descuento automático por segmento (taller / particular), oferta de inauguración con vigencia y precio resultante por referencia, siempre limitado por el margen mínimo | Cambiar: solo gerencia (`catalog.price`) |
| Recordatorios A/B | Recordatorio automático de cotizaciones abiertas, solo con autorización de seguimiento, máximo 2, con enlace de baja y plazo configurable; plantillas A y B y su conversión | Plazo, plantillas y envío manual: `marketing.manage` |
| Contenidos e IA | Precisión de la IA en los 10 PQR + 3 ataques (botón «Medir ahora»), los 8 casos de prueba de las instrucciones y la base de conocimiento de 12 preguntas | Medir: `marketing.manage` |

## Código de campaña propio

Al registrar una campaña se puede dar un **código del enlace** (p. ej. `LANZA-CS360`). El enlace `/catalogo?c=LANZA-CS360` pasa el código al formulario; la solicitud, la cotización y la venta quedan atribuidas a la campaña y suman en su ROAS.

## Precio automático

Precio de lista del catálogo − (descuento del segmento + oferta vigente). Si la suma rompe el margen mínimo (`precios.margen_minimo_pct`), el descuento se limita solo al máximo permitido; sin costo conocido no hay descuento. Por defecto: talleres 5 %, particulares 0 %, oferta «Oferta de inauguración» (LANZA-CS360) 5 % del 2026-12-03 al 2026-12-12.

## Eventos de correo

Desde la migración a Resend estos eventos se envían directamente por correo (ver `docs/correo-resend.md`); los campos de abajo son los que recibe Make cuando se usa como respaldo.

| Evento | Cuándo | Campos útiles |
|---|---|---|
| `marketing.roas_bajo` | Una campaña iniciada y con inversión queda bajo el umbral. Se revisa al abrir la pestaña (máximo un aviso al día por campaña) o con «Enviar alertas ahora» | `campana`, `nombre`, `roas`, `umbral`, `inversion`, `ventas`, `mensaje` |
| `recordatorio.cotizacion` | Se cumple el plazo de una cotización abierta de un cliente que autorizó seguimiento | `para`, `asunto`, `mensaje`, `enlaceBaja`, `numero` (1 o 2), `version` (A o B) |
| `cotizacion.automatica` | Ya existía; ahora trae `descuentoPct`, `descuento`, `oferta` y, con varios productos, `lineas`, `detalleTexto` y `detalleHtml` | Ver `docs/make-cotizacion.md` |

En Make agregue una ruta por cada evento (filtro `evento = …`). El correo del recordatorio debe incluir `enlaceBaja`.

## Cuándo se envían los recordatorios

Los recordatorios pendientes se envían:

1. al llegar cualquier solicitud pública nueva;
2. al abrir la pestaña Recordatorios A/B;
3. con el botón «Enviar pendientes ahora»;
4. con la tarea programada de Vercel (`vercel.json` → `schedules`, cada hora de 7 a. m. a 8 p. m. en Colombia): `GET /api/marketing/recordatorios` con la cabecera `Authorization: Bearer <CRON_SECRET>` (variable de entorno de al menos 16 caracteres). La alerta de ROAS tiene otra tarea diaria a las 8 a. m.

Para la prueba del jurado: plazo de 2 minutos en la pestaña, enviar una solicitud con la casilla de seguimiento marcada y, pasados 2 minutos, abrir la pestaña o pulsar el botón.

## Baja

El enlace `/baja?c=…&t=…` está firmado con `AUTH_SECRET`. La baja se confirma con un botón (no al abrir el enlace) y deja al cliente con «Seguimiento comercial: retirado», con auditoría `BAJA_SEGUIMIENTO`.
