# Trabajo por rol

El Dashboard abre con **Mi día**: las tareas que la persona puede resolver, de la más urgente a la menos.
Cada tarea exige el permiso de ejecutar la acción (no solo de verla) y respeta el alcance de datos del asesor.
Si el administrador cambia los permisos de un rol en Usuarios y Roles, sus tareas y sus avisos cambian también.

| Rol | Tareas de «Mi día» |
| --- | --- |
| Administrador | Todas, y las empresas por aprobar |
| Gerencia | Descuentos por aprobar, saldos por cobrar, diferencias de inventario por autorizar, productos por reponer, asesores sin meta |
| Coordinación | Descuentos por aprobar, seguimientos a su cargo, cotizaciones aceptadas, vencidas y por vencer, clientes sin respuesta, PQR, datos personales, saldos |
| Asesor | Las mismas de Coordinación, solo con su cartera y sin aprobar descuentos |
| Bodega | Pedidos por preparar y despachar, diferencias de conteo, compras por recibir, productos por reponer |
| Logística | Despachados sin entrega, entregas de hoy, atrasadas y fallidas |
| Marketing | Campañas con ROAS bajo el umbral y campañas que terminan en 7 días, publicaciones de la semana y publicaciones sin resultados |

## Dónde se cambia

- Tareas: `lib/mi-dia.ts`. Los conteos de pedidos y cotizaciones usan los mismos filtros de las listas (`lib/filtros.ts`).
- Avisos de la campana: `lib/avisos-internos.ts`. Se guardan por persona; el Administrador solo los recibe si nadie más puede atenderlos.
- Gráficos del tablero: `dashboardScope` en `lib/dashboard-data.ts`. Ventas para quien tiene `quotes.view` o `bi.view`; inventario para quien tiene `inventory.view`.

## Avisos

| Evento | Quién lo recibe |
| --- | --- |
| Pedido nuevo (directo o desde cotización) | Bodega |
| Pedido despachado | Logística, y el asesor y quien creó el pedido |
| Pedido de una tienda en línea ya pagado | Bodega |
| Devolución registrada | El asesor y quien creó el pedido; si hay factura, quienes emiten notas crédito |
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

## Bodega y Logística

- **Recepción parcial** (Compras › Recibir): entra lo que llegó. La orden sigue abierta por lo que falta o se cierra con lo recibido; una orden con mercancía recibida ya no se cancela. La factura del proveedor se registra cuando la orden queda recibida, por lo que entró.
- **Devolución** (Pedidos): `orders.prepare`, solo de pedidos despachados o entregados. Lo que está en buen estado vuelve al stock al costo con que salió; lo averiado queda registrado sin sumar. Cuando regresa todo, el pedido pasa a «Devuelto». **No cambia pagos ni factura**: eso lo hace la nota crédito, que solo ingresa al stock lo que Bodega no había recibido.
- **Lista de alistamiento** (`/admin/pedidos/alistamiento`): pedidos por despachar en orden de ubicación, sin precios, para imprimir.
- **Reparto** (Logística): entregas del día para el celular, con ruta, llamada y cierre. Confirmar una entrega exige el nombre de quien recibe y que Bodega haya despachado el pedido.

Recepción y devolución envían lo que ya estaba registrado al abrir la página (`seen`); si cambió, se rechazan. Así un doble envío no suma dos veces.

## Gerencia y Marketing

- **Aprobaciones** (Dashboard › Aprobaciones): descuentos solicitados (`quotes.approve_discount`) y diferencias de inventario (`inventory.adjust_approve`), con el descuento máximo que respeta el margen y el valor del ajuste. Usa los mismos diálogos y rutas de Cotizaciones e Inventario.
- **Metas por asesor** (Inteligencia de Negocios › Metas): las fija `kpi.goals`; las ve quien tiene `bi.view` y además `quotes.view_all` o `kpi.goals`, y cada asesor ve la suya en su Dashboard. Se guardan por mes en `SystemSetting` (`metas.asesor.AAAA-MM`). Cuentan los pedidos del mes que salieron de una cotización del asesor, sin IVA y con el descuento restado; los cancelados y devueltos no suman.
- **Exportar el tablero**: `dashboard.export`. CSV con los mismos bloques y el mismo alcance que ve la persona; queda en auditoría. Para PDF se usa la impresión del navegador.
- **Editar campañas**: `marketing.manage`. Las cotizaciones y ventas atribuidas salen de los pedidos y no se editan. El código del enlace no se cambia una vez asignado: los enlaces ya compartidos dejarían de sumar.
- **Publicaciones** (Marketing › Publicaciones): calendario del equipo; la plataforma no publica en las redes. Los resultados se registran desde el día de la publicación y vacío no es cero. Las publicaciones pasadas no se eliminan.

## Administrador

- **Editar usuarios** (Usuarios y Roles): `users.manage`. Datos, correo, rol y vínculo. Nadie cambia su propio rol; solo un Administrador modifica a otro, y siempre queda al menos uno activo. El rol Asesor exige colaborador y el rol Cliente, una ficha libre. El correo es único en toda la plataforma.
- **Restablecer contraseña**: genera un enlace de un solo uso (24 horas) que se copia o llega por correo. El administrador no conoce la contraseña, y la actual sirve hasta que se use el enlace. Cambiar el correo o desactivar al usuario anula sus enlaces.
- **Cambiar mi contraseña** (menú de perfil y portal) y **¿Olvidó su contraseña?** (inicio de sesión, enlace de 60 minutos): para todos los roles. Ver `docs/seguridad.md`.
- **Auditoría** (Configuración y Auditoría › Auditoría): `audit.view`. Filtros por usuario, acción, entidad y fechas de Colombia, páginas de 100 y descarga en CSV (hasta 5.000 registros), que también queda registrada. Los contadores internos de los límites de intentos se ocultan salvo que se elijan en «Entidad».

## Cliente (portal)

El cliente siempre es el de la sesión (`portal.own`); un documento de otro cliente responde «no existe». Las reglas están en `lib/portal.ts`.

- **Cotizaciones**: ve el detalle y acepta o rechaza las que tienen precio y siguen vigentes. Aceptar exige que el valor sea el que vio y deja la cotización en «Aceptada»; **no crea el pedido**, porque el asesor verifica existencias y crédito al convertirla. Rechazar pide un motivo, que cuenta en los motivos de pérdida. Una solicitud de descuento sin resolver se cancela.
- **Pedidos**: avance, entrega programada, pagos y saldo. El detalle nunca incluye notas internas, nombres del equipo, mensajero, novedades de entrega ni costos.
- **Repetir compra o pedir actualización**: crea una solicitud de cotización con los productos; el asesor cotiza con el precio de hoy.
- **Mis datos y vehículos**: el cliente cambia contacto, teléfono, dirección y canal preferido. Nombre, documento y correo identifican la cuenta y la facturación: los cambia el equipo.
