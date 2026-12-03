# Mapa y rutas (Entregas y Logística)

## Qué hace
1. **Programar entrega** de un pedido nuevo (no histórico ni cancelado): dirección, municipio, barrio, franja (desde/hasta), peso, volumen y teléfono. Municipio, barrio y teléfono se toman del cliente si se dejan vacíos.
2. **Ubicación automática**: Nominatim (OpenStreetMap, gratuito, 1 consulta por segundo). Si la dirección no aparece, se usa el centro aproximado del barrio o del municipio. El pin se corrige arrastrándolo (queda como «ajustada a mano» y en la auditoría).
3. **Optimizar ruta** por día y jornada (mañana 08:00–13:00, tarde 14:00–18:00), desde la bodega configurada y con la capacidad del vehículo:
   - Con `ORS_API_KEY`: OpenRouteService Optimization (VROOM), que usa tiempos reales por vía y dibuja el trazado.
   - Sin clave o si falla: cálculo local (vecino más cercano con franjas, prioridad a empresas y 2-opt), con trazado en línea recta.
   - Lo que no cabe (peso/volumen) o no alcanza su franja queda «fuera de esta ruta» con el motivo.
4. **Explicar con IA** (Gemini → Claude → reglas): la IA no calcula la ruta; solo la explica al conductor, prioriza empresas y avisa lo que no cabe. Recibe tipo de cliente, barrio, municipio, franja, hora y peso. **Nunca** nombres, teléfonos, direcciones ni números de pedido.
5. **Estados**: Pendiente → En ruta → Entregada / Fallida (con motivo). Al confirmar la entrega de un pedido despachado, el pedido pasa a Entregado.

Peso y volumen vacíos se estiman en 2 kg y 0,01 m³ por unidad.

## Configuración
| Dato | Dónde |
|---|---|
| Bodega (punto de salida) y capacidad del vehículo | Botón «Bodega y vehículo» (parámetros `logistica.bodega`, `logistica.capacidad_kg`, `logistica.capacidad_m3`) |
| `ORS_API_KEY` (opcional) | Variable de entorno en Vercel. Plan gratuito de openrouteservice.org |
| `GEOCODER=off` (opcional) | Desactiva Nominatim |

## Base de datos
Columnas opcionales en `Delivery` y `DeliveryRoute` (script en `docs/migraciones/2026-12-03-mapa-rutas.sql`, aplicado en Supabase el 2026-12-03 antes de desplegar).

## Permisos (en servidor)
- `logistics.view`: ver el mapa y pedir la explicación con IA.
- `logistics.manage` (Logística y Administración): programar entregas, mover pines, optimizar, cambiar estados y la bodega.
Cada acción queda en la auditoría.
