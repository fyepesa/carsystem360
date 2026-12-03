# E-mail marketing

Pestaña **Marketing y Campañas → E-mail marketing** (`/admin/marketing?vista=email`). Sin cambios de esquema.

## Qué hace

| Parte | Detalle |
|---|---|
| Base de clientes | Todos los clientes con su correo y su estado: Autorizado, Sin autorización, Se dio de baja, Sin correo, Correo inválido, Inactivo. Búsqueda, filtro y exportación CSV de los autorizados. |
| Autorización (Ley 1581 de 2012) | Finalidad propia «Promociones por correo», aparte de «Seguimiento comercial». Se obtiene con la casilla de `/solicitar` y de `/registro`, o la registra un asesor con medio y soporte (auditado: `AUTORIZACION_PROMOCIONES`). |
| Envío | Segmento por tipo (talleres/particulares), ciudad y, para gerencia, cartera RFM. Plantilla con la oferta de «Precios y oferta», vista previa, envío de prueba al usuario y confirmación con el número de destinatarios. |
| Límite | `email.limite_diario` (100 por defecto, de 1 a 2.000) y máximo 200 por envío. Lo que no cabe queda para otro día. |
| Medición | Cada envío crea una campaña `CMP-NN` con canal «Correo electrónico» y código `EMAIL-NN`. El botón del correo pasa por `/api/publico/clic` (clic único por cliente, enlace firmado) y abre `/catalogo?c=EMAIL-NN`, así que solicitudes, cotizaciones y ventas se atribuyen solas. Las bajas desde el correo también se cuentan por envío. |
| Baja | `/baja?...&tipo=promociones`: solo retira la autorización de promociones; los recordatorios de cotización siguen como estaban. |

## Cómo se guardan las autorizaciones

`Customer.commPreferences` lleva una cláusula por finalidad, separadas por `; `:

```
Seguimiento comercial: autorizado; Promociones por correo: autorizado (formulario web 2026-12-03)
```

El formato anterior (una sola cláusula de seguimiento) se sigue leyendo igual.

## Envío

Con `RESEND_API_KEY` el envío sale por Resend, con baja de un clic en las cabeceras y rebotes y quejas por webhook (ver `docs/correo-resend.md`). Sin esa variable se usa el escenario de Make de abajo.

## Escenario de Make (respaldo)

El sistema envía un webhook por destinatario al mismo `MAKE_WEBHOOK_URL`, con `evento = email.promocion`:

| Campo | Uso en el módulo Gmail «Send an email» |
|---|---|
| `para` | To |
| `asunto` | Subject |
| `html` | Content (tipo HTML) |
| `texto` | Versión de texto (opcional) |
| `enlaceBaja` | Ya va dentro del HTML; sirve si se quiere en otro canal |
| `campana`, `cliente`, `prueba` | Para filtros o registro |

Agregue en el router una ruta con el filtro `evento = email.promocion` y el módulo de Gmail con esos campos.

## Límites de los servicios (revisados el 2026-12-03)

| Servicio | Límite | Fuente |
|---|---|---|
| Make, plan Free | 1.000 créditos al mes; cada correo gasta al menos 2 (webhook + Gmail), unos 400 a 500 correos al mes compartidos con los demás eventos | [make.com/pricing](https://www.make.com/pricing) |
| Google Workspace | 2.000 mensajes por usuario al día (prueba gratuita: 500) | [Límites de Gmail en Workspace](https://knowledge.workspace.google.com/admin/gmail/gmail-sending-limits-in-google-workspace?hl=en) |
| Gmail personal | Google no lo publica en esa página; la cifra que suele citarse es de unos 500 destinatarios al día | — |
| Brevo, plan Free | 300 correos al día, 100.000 contactos, con el sello «Sent with Brevo» | [Brevo: límites del plan Free](https://help.brevo.com/hc/en-us/articles/208580669) |
| Resend, plan Free | 3.000 correos al mes, 100 al día, 3 dominios; Broadcasts gratis hasta 1.000 contactos | [Resend: precios](https://resend.com/docs/knowledge-base/what-is-resend-pricing) |

Con la base actual (decenas de clientes), Make + Gmail alcanza. Si la base pasa de unos cientos de autorizados, conviene pasar el envío a Brevo o Resend con un dominio propio (SPF, DKIM y DMARC), que además dan aperturas, rebotes y baja automática.
