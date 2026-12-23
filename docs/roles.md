# Trabajo por rol

El Dashboard abre con **Mi día**: las tareas que la persona puede resolver, de la más urgente a la menos.
Cada tarea exige el permiso de ejecutar la acción (no solo de verla) y respeta el alcance de datos del asesor.
Si el administrador cambia los permisos de un rol en Usuarios y Roles, sus tareas y sus avisos cambian también.

| Rol | Tareas de «Mi día» |
| --- | --- |
| Administrador | Todas, y las empresas por aprobar |
| Gerencia | Descuentos por aprobar, saldos por cobrar, diferencias de inventario por autorizar, productos por reponer |
| Coordinación | Descuentos por aprobar, seguimientos a su cargo, cotizaciones aceptadas, vencidas y por vencer, clientes sin respuesta, PQR, datos personales, saldos |
| Asesor | Las mismas de Coordinación, solo con su cartera y sin aprobar descuentos |
| Bodega | Pedidos por preparar y despachar, diferencias de conteo, compras por recibir, productos por reponer |
| Logística | Despachados sin entrega, entregas de hoy, atrasadas y fallidas |
| Marketing | Campañas con ROAS bajo el umbral y campañas que terminan en 7 días |

## Dónde se cambia

- Tareas: `lib/mi-dia.ts`. Los conteos de pedidos y cotizaciones usan los mismos filtros de las listas (`lib/filtros.ts`).
- Avisos de la campana: `lib/avisos-internos.ts`. Se guardan por persona; el Administrador solo los recibe si nadie más puede atenderlos.
- Gráficos del tablero: `dashboardScope` en `lib/dashboard-data.ts`. Ventas para quien tiene `quotes.view` o `bi.view`; inventario para quien tiene `inventory.view`.

## Avisos

| Evento | Quién lo recibe |
| --- | --- |
| Pedido nuevo (directo o desde cotización) | Bodega |
| Pedido despachado | Logística, y el asesor y quien creó el pedido |
| Entrega confirmada o fallida | El asesor y quien creó el pedido |
| Solicitud del portal o solicitud pública sin existencias | Coordinación y asesores |
| PQR radicada en el portal | Coordinación y asesores |
| El cliente acepta o rechaza una cotización en el portal | El asesor de la cotización; si no tiene, quienes convierten en pedido |
| Descuento solicitado | Coordinación y Gerencia |
| Descuento aprobado o rechazado | Quien lo pidió |
| Seguimiento o cotización asignados a otra persona | Esa persona |

## Asesor y Coordinación

- **Ficha del cliente** (`/admin/clientes/[id]`): datos, saldo, seguimientos, cotizaciones, pedidos, vehículos, notas, interacciones y PQR. Cada bloque respeta el permiso y el alcance de quien consulta. Editar exige `crm.edit`; vehículos y notas, `crm.create`. El crédito y las autorizaciones de datos no se editan aquí.
- **Agenda de seguimiento** (CRM › Agenda): cada persona ve lo suyo; con `crm.view_all` o `tasks.assign` se ve la de todo el equipo. Solo `tasks.assign` permite asignar a otra persona. Tener un seguimiento pendiente da acceso a la ficha de ese cliente.
- **Reasignar cotización**: exige `quotes.edit` y `quotes.view_all`. Pasa también los seguimientos pendientes del asesor anterior. Solo aparecen los usuarios activos con código de colaborador.
- **Descuentos**: quien no tiene `quotes.approve_discount` lo solicita; quien lo tiene lo aplica o resuelve la solicitud. Se aplica a todas las líneas sobre el precio cotizado y nunca rompe el margen mínimo.

Seguimientos, recordatorios automáticos y solicitudes de descuento comparten la tabla `FollowUpTask` y se distinguen por el inicio del título (`lib/filtros.ts`): `Recordatorio` y `Descuento ` están reservados. Los KPI de recordatorios dependen de esto.

## Cliente (portal)

El cliente siempre es el de la sesión (`portal.own`); un documento de otro cliente responde «no existe». Las reglas están en `lib/portal.ts`.

- **Cotizaciones**: ve el detalle y acepta o rechaza las que tienen precio y siguen vigentes. Aceptar exige que el valor sea el que vio y deja la cotización en «Aceptada»; **no crea el pedido**, porque el asesor verifica existencias y crédito al convertirla. Rechazar pide un motivo, que cuenta en los motivos de pérdida. Una solicitud de descuento sin resolver se cancela.
- **Pedidos**: avance, entrega programada, pagos y saldo. El detalle nunca incluye notas internas, nombres del equipo, mensajero, novedades de entrega ni costos.
- **Repetir compra o pedir actualización**: crea una solicitud de cotización con los productos; el asesor cotiza con el precio de hoy.
- **Mis datos y vehículos**: el cliente cambia contacto, teléfono, dirección y canal preferido. Nombre, documento y correo identifican la cuenta y la facturación: los cambia el equipo.
