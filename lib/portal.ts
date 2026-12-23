// Portal del cliente: qué puede ver y responder. El cliente siempre es el de la sesión y nunca recibe notas internas,
// nombres del equipo, existencias ni ubicaciones.
import type { Prisma } from '@prisma/client'

export const QUOTE_LABEL: Record<string, string> = {
  NUEVA: 'En preparación', EN_REVISION: 'En revisión', PENDIENTE_INFO: 'Pendiente de información', COTIZADA: 'Lista para responder',
  ENVIADA: 'Lista para responder', EN_SEGUIMIENTO: 'Lista para responder', ACEPTADA: 'Aceptada', RECHAZADA: 'Rechazada',
  VENCIDA: 'Vencida', CONVERTIDA: 'Convertida en pedido',
}
export const ORDER_LABEL: Record<string, string> = {
  PENDIENTE: 'Pendiente', CONFIRMADO: 'Confirmado', PREPARACION: 'En preparación', DESPACHADO: 'Despachado',
  ENTREGADO: 'Entregado', PARCIAL: 'Entrega parcial', CANCELADO: 'Cancelado', DEVUELTO: 'Devuelto', HISTORICO: 'Histórico',
}

/** Pasos que ve el cliente mientras su pedido está en curso. */
export const ORDER_STEPS = ['CONFIRMADO', 'PREPARACION', 'DESPACHADO', 'ENTREGADO'] as const
export const ORDER_IN_PROGRESS = ['PENDIENTE', 'CONFIRMADO', 'PREPARACION', 'DESPACHADO', 'PARCIAL'] as const
/** Pasos ya cumplidos. Una entrega parcial todavía no está entregada. */
export const stepsDone = (status: string) => ORDER_STEPS.indexOf((status === 'PARCIAL' ? 'DESPACHADO' : status) as never) + 1

/** Cotizaciones con precio definido que el cliente puede aceptar o rechazar. */
export const ANSWERABLE_STATUS = ['COTIZADA', 'ENVIADA', 'EN_SEGUIMIENTO'] as const
export function quoteState(q: { status: string; validUntil: Date | null; isHistorical: boolean }, now = new Date()): 'RESPONDER' | 'VENCIDA' | null {
  if (q.isHistorical) return null
  if (q.status === 'VENCIDA') return 'VENCIDA'
  if (!(ANSWERABLE_STATUS as readonly string[]).includes(q.status)) return null
  return q.validUntil && q.validUntil < now ? 'VENCIDA' : 'RESPONDER'
}
/** La misma regla como filtro, para cambiar el estado solo si todavía se puede responder. */
export const answerableWhere = (id: string, customerId: string, now = new Date()) => ({
  id, customerId, deletedAt: null, isHistorical: false, status: { in: [...ANSWERABLE_STATUS] }, OR: [{ validUntil: null }, { validUntil: { gte: now } }],
}) satisfies Prisma.QuotationWhereInput

/** Motivos que el cliente puede elegir y el motivo de pérdida con el que quedan en los indicadores. */
export const REJECT_REASONS = [
  { value: 'Precio', label: 'El precio' },
  { value: 'Compró a competidor', label: 'Ya compré en otro lugar' },
  { value: 'Respuesta tardía', label: 'La respuesta tardó mucho' },
  { value: 'Cliente desistió', label: 'Ya no lo necesito' },
  { value: 'Otro', label: 'Otro motivo' },
] as const

const DELIVERY_LABEL: Record<string, string> = { PROGRAMADA: 'Entrega programada', EN_RUTA: 'En camino', ENTREGADA: 'Entregada', FALLIDA: 'No se pudo entregar; acordaremos una nueva fecha' }
export const deliveryLabel = (s: string) => DELIVERY_LABEL[s] ?? 'Entrega programada'
