// Listas de opciones de los formularios. Salvo donde se indica, son los valores que ya existen en los CSV cargados.
export const CUSTOMER_CHANNELS = ['WhatsApp', 'Teléfono', 'Correo', 'Instagram', 'Google', 'Portal web'] as const;
export const PAYMENT_TERMS = ['Contado', 'Crédito 15 días', 'Crédito 30 días'] as const;
export const CONSENT = ['Sí', 'No', 'No registrado'] as const;

// Interacciones (interacciones.csv). "Portal web" se agrega para las solicitudes hechas desde el portal.
export const INTERACTION_CHANNELS = ['WhatsApp', 'Teléfono', 'Instagram', 'Facebook', 'Mostrador', 'Correo'] as const;
export const INTERACTION_REASONS = [
  'Solicitud de cotización', 'Consulta de disponibilidad', 'Consulta de precio', 'Consulta de compatibilidad',
  'Estado del pedido', 'Reclamo o garantía', 'Seguimiento postventa', 'Consulta de cotización previa',
] as const;
export const CONTACT_ORIGINS = [
  'Cliente recurrente', 'Perfil de Google', 'Publicación Instagram', 'Pauta Instagram', 'Publicación Facebook',
  'Referido', 'Difusión WhatsApp talleres', 'Contacto saliente', 'No registrado',
] as const;
export const INTERACTION_STATUS = [
  { value: 'ABIERTA', label: 'Abierta (requiere seguimiento)' },
  { value: 'CERRADA', label: 'Cerrada' },
] as const;

// PQR (pqr.csv)
export const PQR_TYPES = ['Petición', 'Queja', 'Reclamo', 'Garantía'] as const;
export const PQR_CHANNELS = ['WhatsApp', 'Teléfono', 'Correo', 'Instagram'] as const;
export const PRIORITIES = [
  { value: 'BAJA', label: 'Baja' },
  { value: 'MEDIA', label: 'Media' },
  { value: 'ALTA', label: 'Alta' },
] as const;

// Campañas (campanas.csv)
export const CAMPAIGN_CHANNELS = ['Instagram', 'Instagram y Facebook', 'Google', 'WhatsApp (lista de difusión)'] as const;
export const CAMPAIGN_TYPES = ['Pauta', 'Orgánico', 'Difusión', 'Perfil local'] as const;

// Publicaciones (publicaciones.csv trae Instagram y Facebook; se agregan las demás redes habituales).
export const POST_NETWORKS = ['Instagram', 'Facebook', 'WhatsApp', 'TikTok', 'YouTube', 'LinkedIn', 'Perfil de Google'] as const;
export const POST_FORMATS = ['Imagen', 'Carrusel', 'Reel', 'Historia', 'Video', 'Texto'] as const;

// Inventario: movimientos manuales permitidos a bodega (los ajustes solo salen de una diferencia autorizada).
export const MANUAL_MOVEMENTS = [
  { value: 'ENTRADA', label: 'Entrada (compra o recepción)' },
  { value: 'SALIDA', label: 'Salida (despacho o consumo)' },
  { value: 'DEVOLUCION', label: 'Devolución de cliente (ingresa)' },
] as const;

// Logística (valores del sistema; deliveries/rutas no vienen en los CSV)
export const ROUTE_SHIFTS = ['Mañana', 'Tarde'] as const;

// Cotizaciones
export const QUOTATION_CHANNELS = ['WhatsApp', 'Teléfono', 'Correo', 'Instagram', 'Mostrador', 'Portal web'] as const;
// Estados que un asesor/coordinación puede fijar manualmente (el resto son automáticos: CONVERTIDA, VENCIDA).
export const QUOTATION_STATUS_OPTIONS = [
  { value: 'NUEVA', label: 'Nueva' },
  { value: 'EN_REVISION', label: 'En revisión' },
  { value: 'PENDIENTE_INFO', label: 'Pendiente de información' },
  { value: 'COTIZADA', label: 'Cotizada' },
  { value: 'ENVIADA', label: 'Enviada' },
  { value: 'EN_SEGUIMIENTO', label: 'En seguimiento' },
] as const;
// ACEPTADA y RECHAZADA no se fijan a mano: se llega a ellas con "Cerrar" (ganada → pedido y reserva de stock;
// perdida → motivo obligatorio). Ver /api/cotizaciones/[id]/cerrar.
export const QUOTATION_SETTABLE = QUOTATION_STATUS_OPTIONS.map((s) => s.value) as [string, ...string[]];

// Pedidos: transiciones manuales permitidas (DESPACHADO/ENTREGADO se manejan con acciones dedicadas).
export const ORDER_STATUS_OPTIONS = [
  { value: 'PENDIENTE', label: 'Pendiente' },
  { value: 'CONFIRMADO', label: 'Confirmado' },
  { value: 'PREPARACION', label: 'En preparación' },
  { value: 'ENTREGADO', label: 'Entregado' },
] as const;
export const ORDER_SETTABLE = ORDER_STATUS_OPTIONS.map((s) => s.value) as [string, ...string[]];

export const PAYMENT_METHODS = ['Efectivo', 'Transferencia', 'Tarjeta', 'Datáfono', 'Nequi', 'Daviplata', 'Crédito'] as const;

// Compras: estados de orden de compra.
export const PURCHASE_STATUS = ['BORRADOR', 'ENVIADA', 'RECIBIDA', 'CANCELADA'] as const;

export const opts = (list: readonly string[]) => list.map((v) => ({ value: v, label: v }));

// Formulario público de solicitud: canal por el que el cliente llegó o prefiere la respuesta.
export const SOLICITUD_CHANNELS = ['WhatsApp', 'Correo', 'Teléfono', 'Instagram', 'Facebook', 'Google', 'Portal web'] as const;

// Motivos de pérdida (cotizaciones.csv). Cerrar una cotización como perdida exige uno de ellos.
export const LOSS_REASONS = ['Precio', 'Compró a competidor', 'Respuesta tardía', 'Sin disponibilidad', 'Sin seguimiento', 'Cliente desistió', 'Otro'] as const;
