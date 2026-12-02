// Base de conocimiento del negocio (frente de contenidos, fase 5). Cada respuesta sale de los CSV del
// expediente o de una regla del sistema; la columna «fuente» dice de dónde. Lo que no está en los datos
// se deja para confirmar con un asesor (no se inventa).
export interface FaqItem { pregunta: string; respuesta: string; fuente: string }

export const BASE_CONOCIMIENTO: FaqItem[] = [
  {
    pregunta: '¿Cómo pido una cotización?',
    respuesta: 'Busque el repuesto en el catálogo (/catalogo), pulse «Cotizar» y llene el formulario. Si hay existencias, el precio y la vigencia le llegan de inmediato; si no, un asesor le responde por el canal que eligió.',
    fuente: 'Flujo del MVP (componentes 1 a 3)',
  },
  {
    pregunta: '¿Cuánto tiempo es válida una cotización?',
    respuesta: '15 días calendario desde el envío, salvo que gerencia cambie la vigencia. La fecha exacta aparece en la cotización.',
    fuente: 'Parámetro cotizaciones.vigencia_dias',
  },
  {
    pregunta: '¿Por qué canales atienden?',
    respuesta: 'WhatsApp, correo, teléfono, Instagram, Facebook, Google y el portal web. La solicitud queda registrada con el canal que usted elija.',
    fuente: 'Canales del formulario (lib/catalogs.ts) y clientes.csv',
  },
  {
    pregunta: '¿Qué garantía tienen las pastillas y los discos de freno?',
    respuesta: '6 meses para pastillas delanteras (FR-101) y disco ventilado (FR-102).',
    fuente: 'productos.csv (garantia_meses)',
  },
  {
    pregunta: '¿Qué repuestos tienen 12 meses de garantía?',
    respuesta: 'Kit de distribución (MO-202), amortiguador delantero (SU-301) y batería 12V 60Ah (EL-401). Filtros y termostato tienen 3 meses; rótula, alternador y radiador, 6 meses.',
    fuente: 'productos.csv (garantia_meses)',
  },
  {
    pregunta: '¿La batería EL-401 le sirve a mi carro?',
    respuesta: 'Aplica a varios modelos, pero la polaridad y el tipo de borne dependen del vehículo: el asesor lo confirma con marca, línea y año antes de despachar.',
    fuente: 'productos.csv (compatibilidad de EL-401)',
  },
  {
    pregunta: '¿Para qué vehículos son las pastillas FR-101?',
    respuesta: 'Mazda 3 (2014–2019), Mazda 2 (2015–2020) y CX-30 (2020–2022). Es un juego de 4 con sensor acústico.',
    fuente: 'productos.csv',
  },
  {
    pregunta: '¿Qué pasa si el repuesto no coincide con mi vehículo?',
    respuesta: 'Se registra como reclamo y se gestiona el cambio, como en el caso del alternador con conector distinto (PQR-02). Para evitarlo, indique marca, línea y año al pedir la cotización.',
    fuente: 'pqr.csv (PQR-02) y formulario de solicitud',
  },
  {
    pregunta: '¿Los talleres pueden comprar a crédito?',
    respuesta: 'Algunos talleres tienen crédito a 15 o 30 días según su historial; los demás clientes compran de contado. La condición se confirma con el asesor.',
    fuente: 'clientes.csv (condicion_pago)',
  },
  {
    pregunta: '¿Me cobran el domicilio?',
    respuesta: 'El valor del domicilio no está en el catálogo: el asesor debe informarlo antes de enviar el pedido (fue la causa de la queja PQR-03).',
    fuente: 'pqr.csv (PQR-03)',
  },
  {
    pregunta: '¿Qué hacen con mis datos y cómo dejo de recibir mensajes?',
    respuesta: 'Sus datos se usan para responder su solicitud (Ley 1581 de 2012). Los recordatorios solo llegan si autorizó el seguimiento comercial, son máximo dos por cotización y cada uno trae un enlace para darse de baja.',
    fuente: 'Formulario (autorizaciones separadas) y reglas de seguimiento',
  },
  {
    pregunta: '¿Cómo radico una petición, queja, reclamo o garantía?',
    respuesta: 'Escríbanos por cualquier canal con el número de su compra o cotización y la descripción del problema. Queda registrada como PQR con un responsable y su estado.',
    fuente: 'Módulo PQR y pqr.csv',
  },
]
