# Power BI · conexión de solo lectura a los indicadores

El tablero de Power BI lee los mismos 9 indicadores que muestra el MVP en **Inteligencia de Negocios → Indicadores del MVP (9 KPI)** (`/admin/bi?vista=indicadores`). La conexión es de **solo lectura**: Power BI no ve la base de datos, solo un endpoint de la API que entrega datos sin información personal.

## 1. Crear la clave de lectura (una sola vez)

1. Genere una clave aleatoria de al menos 32 caracteres (por ejemplo, con el generador de contraseñas de su navegador o con `openssl rand -hex 24`).
2. En Vercel → Project → Settings → Environment Variables, cree `BI_READONLY_TOKEN` con esa clave, marcada como **Sensitive**, en Production.
3. Redespliegue. La clave nunca va en el código, en el repositorio ni en el navegador.

## 2. Conectar Power BI Desktop

Obtener datos → **Web** → **Avanzado**:

| Consulta | URL | Contenido |
|---|---|---|
| Indicadores | `https://carsystem360.vercel.app/api/indicadores?formato=tabla` | Una fila por indicador: nombre, unidad, sentido, línea base, meta, actual, estado y casos |
| Detalle | `https://carsystem360.vercel.app/api/indicadores?formato=detalle` | Segmentos (taller/particular), campañas (ROAS) y versiones A/B |
| Cotizaciones | `https://carsystem360.vercel.app/api/indicadores?formato=cotizaciones` | Cotizaciones sin datos personales: fecha, canal, estado, horas de respuesta, periodo (Línea base o MVP), tipo de cliente, motivo de pérdida y totales |

En **Parámetros de encabezado de solicitud HTTP** agregue `Authorization` con el valor `Bearer <su clave>`. Nivel de privacidad: Organizacional. Luego **Transformar datos** → convertir la lista en tabla → expandir columnas.

## 3. Medidas sugeridas (DAX)

```DAX
Mediana respuesta (h) = MEDIAN ( Cotizaciones[horas_respuesta] )
Tasa de cierre = DIVIDE (
    COUNTROWS ( FILTER ( Cotizaciones, Cotizaciones[estado] IN { "ACEPTADA", "CONVERTIDA" } ) ),
    COUNTROWS ( FILTER ( Cotizaciones, Cotizaciones[estado] IN { "ACEPTADA", "CONVERTIDA", "RECHAZADA", "VENCIDA" } ) ) )
Cumple meta = IF ( Indicadores[estado] = "verde", 1, 0 )
```

Use la columna `periodo` como segmentador para comparar la **línea base** con el **MVP**, y la tabla Indicadores para tarjetas con semáforo (verde, amarillo, rojo, sin_datos).

## 4. Entregable

Guarde el archivo como `docs/carsystem360-indicadores.pbix`. Si la clave cambia, actualícela en Power BI en Configuración de origen de datos.
