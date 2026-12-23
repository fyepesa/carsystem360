// Filtros rápidos de las listas. Los usan las páginas y «Mi día», para que el número de la tarjeta
// sea el mismo que la cantidad de filas que se abre.
import type { Prisma } from '@prisma/client'
import { OPEN_BALANCE_WHERE } from '@/lib/credito'

export const OPEN_QUOTE_STATUS = ['NUEVA', 'EN_REVISION', 'PENDIENTE_INFO', 'COTIZADA', 'ENVIADA', 'EN_SEGUIMIENTO'] as const

/** Inicio del título de una solicitud de descuento (ver lib/seguimiento.ts). */
export const DISCOUNT_PREFIX = 'Descuento '
/** Inicio del título de un recordatorio automático (ver lib/marketing.ts). */
export const REMINDER_PREFIX = 'Recordatorio'

/** Solo seguimientos de personas. */
export const MANUAL_TASK_WHERE = {
  NOT: [{ title: { startsWith: REMINDER_PREFIX, mode: 'insensitive' } }, { title: { startsWith: DISCOUNT_PREFIX } }],
} satisfies Prisma.FollowUpTaskWhereInput

export const ORDER_FILTERS = {
  por_despachar: { label: 'Por despachar', where: { isHistorical: false, status: { in: ['CONFIRMADO', 'PREPARACION'] } } },
  sin_entrega: { label: 'Despachados sin entrega programada', where: { isHistorical: false, isDirectSale: false, status: 'DESPACHADO', deliveries: { none: {} } } },
  // La venta de mostrador se entrega en el punto de venta; una entrega fallida queda resuelta cuando el pedido tiene otra.
  entrega_fallida: { label: 'Entregas fallidas por reprogramar', where: { isHistorical: false, status: 'DESPACHADO', AND: [{ deliveries: { some: { status: 'FALLIDA' } } }, { deliveries: { none: { status: { not: 'FALLIDA' } } } }] } },
  por_cobrar: { label: 'Con saldo por cobrar', where: OPEN_BALANCE_WHERE },
} satisfies Record<string, { label: string; where: Prisma.OrderWhereInput }>

export const QUOTE_FILTERS = {
  aceptadas: { label: 'Aceptadas sin pedido', where: () => ({ status: 'ACEPTADA', order: null, isHistorical: false }) },
  vencidas: { label: 'Abiertas ya vencidas', where: (now) => ({ status: { in: [...OPEN_QUOTE_STATUS] }, validUntil: { lt: now } }) },
  por_vencer: { label: 'Vencen en 3 días', where: (now) => ({ status: { in: [...OPEN_QUOTE_STATUS] }, validUntil: { gte: now, lt: new Date(now.getTime() + 3 * 86_400_000) } }) },
  descuentos: { label: 'Con descuento por aprobar', where: () => ({ isHistorical: false, status: { in: [...OPEN_QUOTE_STATUS] }, tasks: { some: { status: 'PENDIENTE', title: { startsWith: DISCOUNT_PREFIX } } } }) },
} satisfies Record<string, { label: string; where: (now: Date) => Prisma.QuotationWhereInput }>

export const orderFilter = (v?: string) => (v && Object.keys(ORDER_FILTERS).includes(v) ? (v as keyof typeof ORDER_FILTERS) : null)
export const quoteFilter = (v?: string) => (v && Object.keys(QUOTE_FILTERS).includes(v) ? (v as keyof typeof QUOTE_FILTERS) : null)
