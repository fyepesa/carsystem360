import type { Pagina } from './tipos'

const FECHA = { publicado: '2026-12-22', actualizado: '2026-12-22' }

export const SOLUCIONES: Pagina[] = [
  {
    ...FECHA,
    slug: 'inventario-y-bodegas',
    busqueda: 'software de inventario para bodegas',
    title: 'Software de inventario para una o varias bodegas',
    description: 'Existencias por bodega, traslados, kardex, conteos físicos, costo promedio y compras sugeridas para almacenes y distribuidoras en Colombia.',
    h1: 'Software de inventario para almacenes con una o varias bodegas',
    nombre: 'Inventario y bodegas',
    entrada: 'Un inventario confiable responde tres preguntas sin salir a contar: cuánto hay, dónde está y cuánto se puede vender todavía.',
    secciones: [
      {
        titulo: 'Disponible no es lo mismo que existente',
        parrafos: ['Al ganar una cotización, el sistema crea el pedido y reserva las unidades. Así dos asesores no venden la misma mercancía.'],
        tabla: {
          columnas: ['Dato', 'Qué significa', 'Ejemplo'],
          filas: [
            ['Existencias', 'Unidades físicas en la bodega', '10'],
            ['Reservado', 'Unidades comprometidas en pedidos sin despachar', '4'],
            ['Disponible', 'Lo que todavía se puede vender', '6'],
          ],
        },
      },
      {
        titulo: 'Cada movimiento deja rastro',
        lista: [
          'Existencias por bodega y traslados entre sedes.',
          'Kardex con el motivo y el responsable de cada movimiento.',
          'Conteos físicos con las diferencias a la vista antes de ajustar.',
          'Recepción parcial: entra lo que llegó y la orden de compra sigue abierta por lo que falta.',
          'Costo promedio ponderado, recalculado en cada recepción de mercancía.',
        ],
      },
      {
        titulo: 'Compre antes de quedarse sin producto',
        parrafos: ['Usted define el mínimo de cada referencia. Cuando lo disponible más lo que viene en camino no lo supera, el sistema sugiere cuánto pedir y lo agrupa por proveedor.'],
      },
      {
        titulo: 'Para qué operaciones no es',
        parrafos: ['Hoy no maneja lotes, fechas de vencimiento, números de serie ni lectura con código de barras. Si vende alimentos o medicamentos, o si almacena mercancía de terceros y cobra por espacio, necesita un sistema especializado en eso.'],
      },
    ],
    preguntas: [
      { p: '¿Sirve si tengo más de una sede?', r: 'Sí. Cada bodega lleva sus propias existencias y los traslados entre bodegas quedan registrados en el kardex.' },
      { p: '¿Puedo ver el costo de mi inventario?', r: 'Sí. Cada recepción con costo actualiza el costo promedio ponderado del producto.' },
    ],
    relacionadas: ['/guias/punto-de-reorden', '/guias/conteo-fisico-de-inventario', '/software/logistica-y-entregas'],
    imagen: { src: '/sitio/inventario.webp', alt: 'Existencias por bodega en CarSystem360, con datos de ejemplo de un almacén de repuestos', ancho: 1440, alto: 900 },
  },
  {
    ...FECHA,
    slug: 'logistica-y-entregas',
    busqueda: 'software de rutas de entrega para distribuidoras',
    title: 'Software de logística y rutas de entrega para almacenes',
    description: 'Aliste pedidos, organice las rutas de entrega en el mapa y confirme quién recibió, con el inventario actualizado desde el despacho.',
    h1: 'Software de logística para alistar, repartir y confirmar entregas',
    nombre: 'Logística y entregas',
    entrada: 'La venta no termina con la factura. Termina cuando el cliente recibe lo que pidió, y ese último tramo suele manejarse por llamadas y papeles.',
    secciones: [
      {
        titulo: 'Del pedido a la puerta del cliente',
        pasos: [
          'Bodega recibe la lista de alistamiento en el orden en que está ubicada la mercancía.',
          'Al despachar, las unidades salen del inventario.',
          'Logística programa la entrega con dirección, franja horaria, peso y volumen.',
          'El conductor ve sus entregas del día en el celular y registra el nombre de quien recibe, o el motivo si no pudo entregar.',
        ],
      },
      {
        titulo: 'Rutas que caben en el vehículo y en el horario',
        parrafos: [
          'El sistema ubica las direcciones en el mapa y ordena las paradas según la bodega de salida, la franja prometida y la capacidad del vehículo. Lo que no cabe o no alcanza a llegar queda por fuera de la ruta con su motivo, para reprogramarlo antes de salir.',
          'Si una dirección queda mal ubicada, se corrige arrastrando el punto en el mapa.',
        ],
      },
      {
        titulo: 'Devoluciones sin descuadrar la bodega',
        parrafos: ['Lo que vuelve en buen estado regresa al inventario al costo con el que salió. Lo averiado queda registrado sin sumar existencias.'],
      },
      {
        titulo: 'Para quién es y para quién no',
        tabla: {
          columnas: ['Operación', '¿Le sirve?'],
          filas: [
            ['Almacén o distribuidora que entrega su propia mercancía', 'Sí, es el caso para el que está hecho'],
            ['Empresa con varias bodegas y reparto local', 'Sí'],
            ['Transportadora que mueve carga de terceros', 'No: no maneja manifiestos de carga, fletes ni GPS de la flota'],
            ['Operador logístico que almacena mercancía de sus clientes', 'No: no separa inventario por dueño ni cobra almacenamiento'],
          ],
        },
      },
    ],
    preguntas: [
      { p: '¿Necesito vehículos propios?', r: 'No para usar el sistema. Las rutas están pensadas para el reparto que usted organiza, con vehículos propios o contratados.' },
      { p: '¿Rastrea el vehículo en tiempo real?', r: 'No. Muestra el estado de cada entrega: pendiente, en ruta, entregada o fallida.' },
    ],
    relacionadas: ['/software/inventario-y-bodegas', '/software/cotizaciones-y-ventas', '/guias/conteo-fisico-de-inventario'],
  },
  {
    ...FECHA,
    slug: 'cotizaciones-y-ventas',
    busqueda: 'software de cotizaciones y pedidos',
    title: 'Software de cotizaciones y pedidos con inventario real',
    description: 'Cotice con precio y existencias reales, envíe la cotización por correo, haga seguimiento y conviértala en pedido con reserva de inventario.',
    h1: 'Software de cotizaciones con seguimiento hasta la venta',
    nombre: 'Cotizaciones y ventas',
    entrada: 'El cliente que pide precio suele preguntar en varios sitios. Responder rápido, con el precio correcto y el producto disponible, ayuda a que la venta se quede con usted.',
    secciones: [
      {
        titulo: 'De la solicitud al pedido',
        pasos: [
          'El cliente pide desde el catálogo en línea o el asesor registra la solicitud.',
          'Si hay existencias, la cotización sale por correo con precio, IVA y vigencia. Si no las hay, pasa a un asesor.',
          'El sistema recuerda las cotizaciones sin respuesta, con un máximo de dos recordatorios y enlace para no recibir más.',
          'Al cerrarla como ganada se crea el pedido y se reservan las unidades. Si se pierde, queda el motivo.',
        ],
      },
      {
        titulo: 'Descuentos sin regalar el margen',
        parrafos: ['El precio sale siempre del catálogo. Los descuentos respetan un margen mínimo que define la gerencia y los que se salen de la regla piden aprobación.'],
      },
      {
        titulo: 'Clientes con crédito, bajo control',
        parrafos: ['Cada cliente puede tener cupo y plazo. El sistema avisa al vender cuando hay pedidos vencidos o el cupo no alcanza, y la cartera muestra quién debe y desde cuándo.'],
      },
      {
        titulo: 'Lo que la gerencia puede medir',
        lista: ['Tasa de cierre por asesor y por canal.', 'Motivos por los que se pierden las cotizaciones.', 'Tiempo de respuesta a las solicitudes.', 'Avance de cada asesor frente a su meta.'],
      },
    ],
    preguntas: [
      { p: '¿Se pueden cotizar varios productos a la vez?', r: 'Sí. Si unos tienen existencias y otros no, los disponibles se cotizan de inmediato y los demás pasan a un asesor.' },
      { p: '¿El cliente puede revisar sus pedidos?', r: 'Sí. Tiene un portal donde ve sus cotizaciones y pedidos, y desde donde puede aceptar una cotización.' },
    ],
    relacionadas: ['/guias/calcular-precio-de-venta', '/software/logistica-y-entregas', '/software/facturacion-y-contabilidad'],
  },
  {
    ...FECHA,
    slug: 'facturacion-y-contabilidad',
    busqueda: 'software de facturación y contabilidad con inventario',
    title: 'Facturación y contabilidad conectadas al inventario',
    description: 'Ventas, cartera, cuentas por pagar y contabilidad de partida doble conectadas al inventario, con la factura electrónica lista para su proveedor tecnológico.',
    h1: 'Facturación y contabilidad para almacenes, conectadas al inventario',
    nombre: 'Facturación y contabilidad',
    entrada: 'Cuando la venta, el inventario y la contabilidad viven en programas distintos, alguien termina digitando lo mismo varias veces. Aquí cada factura mueve las cuentas y el costo de la mercancía en un solo paso.',
    secciones: [
      {
        titulo: 'Una venta, un comprobante completo',
        parrafos: ['La factura registra el ingreso, el IVA, la cuenta por cobrar y el costo de ventas. Los pagos y las retenciones que practica el cliente se cruzan contra esa misma factura.'],
      },
      {
        titulo: 'Factura electrónica: qué incluye y qué debe contratar',
        parrafos: [
          'CarSystem360 valida el documento, lo numera con su resolución y calcula el CUFE. Para transmitirlo a la DIAN se necesita un proveedor tecnológico autorizado, que firma y envía el documento, y completar antes la habilitación.',
          'Lo decimos con claridad porque es un costo y un trámite que conviene tener en cuenta antes de elegir cualquier programa.',
        ],
      },
      {
        titulo: 'Qué puede llevar',
        lista: ['Comprobantes, libro auxiliar y balance de prueba con el PUC como base editable.', 'Cuentas por pagar a proveedores y antigüedad de saldos.', 'IVA y retenciones con tarifas que usted configura.', 'Cierres de periodo que impiden modificar meses ya revisados.'],
      },
      {
        titulo: 'Lo que hoy no hace',
        parrafos: ['No incluye nómina electrónica, información exógena ni el diligenciamiento de los formularios 300 y 350. Los informes sirven como base para que su contador los prepare.'],
      },
    ],
    preguntas: [
      { p: '¿Necesito un contador?', r: 'Sí. El sistema registra y organiza la información, pero la parametrización, las tarifas y las declaraciones las debe validar su contador.' },
      { p: '¿Puedo empezar a mitad de año?', r: 'Sí. Se define una fecha de inicio y los saldos anteriores se cargan con un comprobante de saldos iniciales.' },
    ],
    relacionadas: ['/software/inventario-y-bodegas', '/software/cotizaciones-y-ventas', '/guias/calcular-precio-de-venta'],
  },
  {
    ...FECHA,
    slug: 'tienda-en-linea',
    busqueda: 'conectar Shopify o WooCommerce con inventario',
    title: 'Shopify y WooCommerce conectados a su inventario',
    description: 'Conecte Shopify o WooCommerce con el inventario de su almacén: pedidos en un solo lugar y existencias actualizadas en la tienda.',
    h1: 'Tienda en línea conectada con el inventario de su almacén',
    nombre: 'Tienda en línea',
    entrada: 'Vender en el mostrador y en internet con dos inventarios separados termina en pedidos que no se pueden cumplir. La solución es que ambos canales descuenten de las mismas existencias.',
    secciones: [
      {
        titulo: 'Dos formas de vender en línea',
        tabla: {
          columnas: ['Opción', 'Cuándo conviene'],
          filas: [
            ['Catálogo con cotización de CarSystem360', 'Sus clientes son empresas o talleres que piden precio antes de comprar.'],
            ['Shopify o WooCommerce conectado', 'Ya tiene una tienda, o vende referencias que el cliente final compra sin asesoría.'],
          ],
        },
      },
      {
        titulo: 'Qué se sincroniza con la tienda',
        lista: ['Los pedidos de la tienda entran a CarSystem360.', 'Las existencias disponibles se publican en la tienda según las bodegas que elija.', 'Una revisión programada detecta los pedidos que no llegaron por un corte de conexión.', 'Los productos se relacionan por su código (SKU).'],
      },
      {
        titulo: 'Límites que conviene conocer',
        parrafos: ['El valor del envío no se suma al total del pedido y una cancelación hecha en CarSystem360 no cancela el pedido en la tienda: hay que cancelarlo en ambos lados.'],
      },
    ],
    preguntas: [
      { p: '¿Puedo registrarme como persona natural?', r: 'Sí. Para comercio electrónico, una persona natural se registra con su RUT.' },
      { p: '¿Necesito tener la tienda creada?', r: 'No. Puede empezar con el catálogo de cotización y conectar la tienda después.' },
    ],
    relacionadas: ['/software/inventario-y-bodegas', '/software/logistica-y-entregas', '/guias/punto-de-reorden'],
  },
  {
    ...FECHA,
    slug: 'almacenes-de-repuestos',
    busqueda: 'software para almacén de repuestos',
    title: 'Software para almacenes de repuestos en Colombia',
    description: 'Encuentre la pieza por marca, línea y año, cotice con existencias reales y controle el crédito de los talleres en su almacén de repuestos.',
    h1: 'Software para almacenes de repuestos, con compatibilidad por vehículo',
    nombre: 'Almacenes de repuestos',
    entrada: 'En un almacén de repuestos no basta con saber cuántas unidades hay. Hay que saber a qué vehículo le sirven, en qué bodega están y cuántas ya están comprometidas con otro cliente.',
    secciones: [
      {
        titulo: 'Busque por el vehículo del cliente, no solo por el código',
        parrafos: [
          'Cada referencia guarda la marca, la línea y el rango de años de los vehículos a los que aplica. El asesor filtra por el carro que tiene el cliente y ve las referencias compatibles, con precio y disponibilidad.',
          'Cuando la compatibilidad depende de un detalle, como la polaridad de una batería o la rosca de un filtro, la referencia se marca «por confirmar» para que nadie la prometa sin revisar.',
        ],
      },
      {
        titulo: 'Atienda talleres sin perder el control del crédito',
        parrafos: ['Cada taller puede tener cupo, plazo y descuento propio. El sistema avisa al vender cuando hay pedidos vencidos o el cupo no alcanza, y la gerencia define el margen mínimo que ningún descuento puede romper.'],
      },
      {
        titulo: 'Un catálogo en línea que cotiza solo',
        parrafos: ['El cliente busca su vehículo, arma la lista y pide precio. Si hay existencias, la cotización le llega por correo en ese momento. Si no las hay, la solicitud pasa a un asesor.'],
      },
      {
        titulo: 'Garantías y reclamos con respuesta',
        parrafos: ['Las peticiones, quejas, reclamos y garantías quedan registradas con su responsable, ligadas al cliente.'],
      },
    ],
    preguntas: [
      { p: '¿Puedo registrar repuestos de motos?', r: 'Sí. La compatibilidad se escribe por marca, línea y año, así que sirve para cualquier tipo de vehículo.' },
      { p: '¿Sirve si tengo más de una sede?', r: 'Sí. Cada bodega lleva sus propias existencias y se hacen traslados entre ellas.' },
    ],
    relacionadas: ['/guias/compatibilidad-de-repuestos', '/software/inventario-y-bodegas', '/software/cotizaciones-y-ventas'],
    imagen: { src: '/sitio/catalogo.webp', alt: 'Catálogo de repuestos con filtro por marca, línea y año en CarSystem360, con datos de ejemplo', ancho: 1440, alto: 900 },
  },
]
