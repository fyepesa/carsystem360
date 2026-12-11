# Contabilidad, factura electrónica y cuentas por pagar (Fase B)

CarSystem360 lleva su propia contabilidad de partida doble y deja lista una capa de integración para (a) transmitir la
factura electrónica a la DIAN mediante un proveedor tecnológico y (b) enviar los comprobantes a Siigo o Alegra.

## Dónde está cada cosa

| Función | Ubicación | Permiso |
|---|---|---|
| Emitir factura electrónica, notas crédito, retenciones del cliente | Ventas y pedidos › Facturas electrónicas (y botón «Facturar» en cada pedido) | `invoicing.issue` |
| Facturas de proveedores, pagos, antigüedad de saldos | Proveedores y compras › Cuentas por pagar | `payables.manage` |
| Libro contable: comprobantes, informes, PUC, terceros, impuestos, resoluciones, cierres, integraciones | Contabilidad (módulo nuevo) | `accounting.view` / `accounting.manage` / `accounting.close` |

**Por qué un módulo nuevo.** La preferencia del proyecto es agregar pestañas a módulos existentes, y así se hizo con la
facturación (en Pedidos) y las cuentas por pagar (en Compras). El libro contable, en cambio, no pertenece a ningún módulo
operativo: lo consulta gerencia o el contador, cruza ventas, compras, pagos e impuestos y tiene sus propios permisos y
cierres. Meterlo en BI o en Configuración mezclaría análisis o parámetros técnicos con registros legales.

Roles por defecto: Administrador todo; Gerencia consulta y cierra periodos; Coordinación factura. Se ajustan en Usuarios y roles.

## Asientos automáticos

| Documento | Comprobante | Movimiento |
|---|---|---|
| Factura de venta aceptada | FV | Db 130505 clientes · Cr 4135 ingresos · Cr 2408 IVA · Db 6135 costo / Cr 1435 inventario · cruce de anticipos 280505 |
| Pago de pedido (desde la fecha de inicio) | RC | Db 110505 caja (efectivo) o 111005 bancos · Cr 130505 (si ya hay factura) o 280505 anticipo |
| Retenciones que nos practica el cliente | RC | Db 135515 / 135517 / 135518 · Cr 130505 |
| Nota crédito | NC | Db 4175 devoluciones · Db 2408 · Cr 130505 (y reverso del costo si la mercancía vuelve) |
| Factura de proveedor | FC | Db 1435 o gasto · Db 2408 IVA descontable · Cr 2365xx / 2367 / 2368 retenciones · Cr 220505 o 2335 |
| Pago a proveedor | CE | Db 220505 o 2335 · Cr caja o bancos |
| Nota contable / saldos iniciales | CC / SI | Manual, debe cuadrar |
| Cierre anual | CI | Cancela clases 4-7 contra 5905 y lleva el resultado a 3605 / 3610 |

Las cuentas se cambian en Contabilidad › Parametrización. Cada documento genera un único comprobante (llave
`sourceKey`), así que contabilizar pendientes se puede repetir sin duplicar. Un periodo cerrado no admite comprobantes.

## Factura electrónica

- Proveedor por defecto: **simulado**. Valida el documento, numera con la resolución vigente y calcula el CUFE con
  SHA-384 según el anexo técnico (Resolución DIAN 000165 de 2023), pero **no transmite a la DIAN**.
- Para producción se contrata un proveedor tecnológico autorizado y en Vercel se definen `EINVOICE_PROVIDER=http`,
  `EINVOICE_API_URL` y `EINVOICE_API_TOKEN`. El mapeo de la respuesta está en `lib/integraciones/factura-electronica.ts`
  (`parseHttpResponse`) y se ajusta al contrato de ese proveedor. La firma XML UBL 2.1 la hace el proveedor.
- Antes de producción la DIAN exige el set de pruebas de habilitación.

## Siigo y Alegra

`lib/integraciones/software-contable.ts`. Sin credenciales la carga queda «preparada» en `IntegrationEvent`.

- Siigo: `SIIGO_USERNAME`, `SIIGO_ACCESS_KEY`, `SIIGO_PARTNER_ID`, `SIIGO_JOURNAL_DOCUMENT_ID` (opcional `SIIGO_API_URL`).
  Autenticación `POST /auth`, comprobantes `POST /v1/journals` con códigos PUC.
- Alegra: `ALEGRA_USER`, `ALEGRA_TOKEN` (opcional `ALEGRA_API_URL`). `POST /api/v1/journals` con el id interno de cada
  cuenta: el mapeo PUC → id se guarda en Contabilidad › Parametrización.

Ninguno se ha probado con una cuenta real: hace falta una cuenta de pruebas de cada software.

## Normativa usada (verificada el 2026-12-11)

- UVT 2026: $52.374 — Resolución DIAN 000238 de 2025.
  https://normograma.dian.gov.co/dian/compilacion/docs/resolucion_dian_0238_2025.htm
- Retención en la fuente: Decreto 572 de 2025 (compras 10 UVT, 2,5 % / 3,5 %; servicios 2 UVT, 4 % / 6 %). Suspendido
  provisionalmente del 8-may al 30-jun-2026 (Comunicado DIAN 070 de 2026) y vigente de nuevo desde el 1-jul-2026; el
  proceso de nulidad sigue abierto.
  https://www.dian.gov.co/Prensa/Paginas/NG-Comunicado-de-Prensa-070-2026.aspx
- Factura electrónica: Resolución DIAN 000165 de 2023 y su anexo técnico.
  https://normograma.dian.gov.co/dian/compilacion/docs/pdf/resolucion_dian_0165_2023.pdf
- PUC para comerciantes: Decreto 2650 de 1993 (base editable; la debe validar el contador).

Las tarifas son parámetros editables (Contabilidad › Impuestos): el sistema aplica lo que esté configurado.

## Límites conocidos

- La contabilidad empieza en la fecha de inicio configurada: los saldos anteriores se cargan con un comprobante SI.
- El costo de ventas usa el costo guardado en la línea del pedido (no hay costo promedio por bodega: eso es la Fase C).
- No hay nómina electrónica, documento soporte electrónico transmitido ni exógena (medios magnéticos).
- Los informes de IVA y retenciones son base para las declaraciones; no generan los formularios 300 y 350.
