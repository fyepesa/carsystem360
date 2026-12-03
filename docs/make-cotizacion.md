# Correo de la cotización en Make (varios productos)

Desde que el catálogo permite cotizar varios productos, el evento `cotizacion.automatica` trae el detalle de todas las líneas. Los campos anteriores se conservan, así que el escenario actual sigue funcionando sin cambios.

## Campos del evento `cotizacion.automatica`

| Campo | Con un producto | Con varios productos |
|---|---|---|
| `cotizacion`, `para`, `cliente`, `canal` | Igual que antes | Igual que antes |
| `sku` | `FR-101` | `FR-101, FI-601, EL-402` |
| `producto` | Nombre del producto | `Pastillas… (3), Filtro de aire (1), …` |
| `cantidad` | Unidades | Suma de unidades de todas las líneas |
| `precioUnitario` | Precio de lista | Vacío (cada línea tiene el suyo) |
| `lineas` | Lista con `sku`, `producto`, `cantidad`, `precioUnitario`, `descuentoPct`, `totalLinea` | Igual, una por producto |
| `numeroLineas` | 1 | Número de productos |
| `detalleTexto` | Una línea de texto por producto | Igual |
| `detalleHtml` | Tabla HTML lista para el correo | Igual |
| `subtotal`, `descuento`, `iva`, `total`, `vigenteHasta`, `descuentoPct`, `oferta` | Totales de la cotización | Totales de la cotización (`descuentoPct` es el mayor aplicado) |
| `pendientesAsesor` | `null` | Si alguna referencia no tenía existencias: `{ solicitud, detalle }` |

`solicitud.sin_existencias` también trae `lineas` (con `disponible`), `detalleTexto` y `cotizacionAutomatica` (el número de la cotización hecha con el resto, si la hubo).

## Qué cambiar en el módulo de Gmail (recomendado)

1. Abra la ruta del filtro `evento = cotizacion.automatica` y el módulo **Gmail → Send an email**.
2. En **Content type** elija **HTML**.
3. En el cuerpo, reemplace las filas de producto, cantidad y precio unitario por `{{1.detalleHtml}}` (o `{{1.detalleTexto}}` si deja el correo en texto plano).
4. Deje subtotal, descuento, IVA, total y vigencia como están.
5. Opcional: agregue un párrafo con `{{1.pendientesAsesor.detalle}}` para avisar qué referencias atenderá un asesor, y muéstrelo solo si el campo no está vacío.
6. Pulse **Run once** y envíe una cotización con dos productos desde `/catalogo` para que Make reconozca los campos nuevos.

El número `1.` corresponde al módulo del webhook; si en su escenario tiene otro número, use ese.
