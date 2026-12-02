# Instrucciones de la IA · Bandeja del asesor (versión `bandeja-v1`)

**Uso:** clasificar la urgencia de las solicitudes de cotización que no se pueden responder automáticamente (sin existencias suficientes) y proponer un borrador de respuesta. **El asesor siempre revisa, edita y confirma antes de enviar.**

| Elemento | Valor |
|---|---|
| Proveedor principal | Google Gemini (Google AI Studio, plan gratuito), modelo `GEMINI_MODEL` (por defecto `gemini-3.8-flash`) y alterno `GEMINI_FALLBACK_MODEL` (`gemini-3.6-flash`); ante alta demanda (503) o cuota (429) reintenta una vez |
| Respaldo | Claude (`ANTHROPIC_MODEL`) si hay `ANTHROPIC_API_KEY`; si ningún proveedor responde, reglas y plantilla segura |
| Código | `lib/ai-inbox.ts` (llamadas) y `lib/ai-inbox-rules.ts` (instrucciones, reglas y controles) |
| Registro | Cada análisis queda en `IntegrationEvent` (`provider = 'ia'`) con urgencia, justificación, borrador, alertas, proveedor, modelo y versión de instrucciones |
| Salida | JSON validado: `urgencia` (ALTA, MEDIA, BAJA), `justificacion`, `borrador` |

## Datos que se envían al modelo (minimización)

Solo el expediente del caso: código de solicitud, canal, tipo de cliente, referencia, producto, cantidad pedida, unidades disponibles, vehículo, horas de espera y el mensaje del cliente. **No** se envían nombre, teléfono ni correo; los correos y números que el cliente escriba dentro del mensaje se reemplazan por `[correo]` y `[número]` antes de salir.

## Controles (no dependen del modelo)

1. **Precio y descuentos:** si el borrador menciona valores, porcentajes, descuentos, promociones, plazos de entrega, enlaces o correos, se descarta y se usa la plantilla segura. La IA nunca fija precios: el precio solo sale del catálogo.
2. **Manipulación (prompt injection):** el mensaje del cliente va delimitado como dato; se eliminan etiquetas falsas. Si el texto trae instrucciones para la IA, se marca una alerta y la urgencia queda la de reglas.
3. **Piso de urgencia:** con 4 horas o más sin respuesta la solicitud es ALTA, diga lo que diga el modelo.
4. **Confirmación humana:** nada sale al cliente sin que el asesor pulse «Confirmo: enviar al cliente». Se audita si el texto final difiere del borrador.

## Texto de las instrucciones

El texto vigente está en la constante `SYSTEM_PROMPT` de `lib/ai-inbox-rules.ts`. Cualquier cambio debe subir la versión (`PROMPT_VERSION`) y registrarse aquí.

| Versión | Fecha | Cambio |
|---|---|---|
| bandeja-v1 | 2026-12-02 | Versión inicial: urgencia ALTA/MEDIA/BAJA, borrador de 60 a 120 palabras, sin precios ni plazos |

## Pruebas

`yarn test` ejecuta `tests/bandeja-ia.test.ts` y `tests/bandeja-proveedor.test.ts`: clasificación de urgencia, tres ataques de manipulación, borradores con precio, fallo del proveedor y que el correo del cliente no salga hacia Gemini.
