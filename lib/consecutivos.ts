// Consecutivos sin duplicados (pedidos, cotizaciones, órdenes de compra, clientes, interacciones, PQR, campañas).
//
// Antes cada creación leía TODOS los códigos de la tabla y calculaba el siguiente en memoria: dos usuarios al
// mismo tiempo obtenían el mismo número y uno fallaba por la restricción única. Ahora, dentro de la misma
// transacción que crea el registro:
// 1. Se toma un candado de PostgreSQL por serie (pg_advisory_xact_lock). Otra transacción que pida la misma
//    serie espera a que esta confirme o revierta; el candado se libera solo al terminar la transacción, por
//    eso funciona con el pooler de Supabase en modo transacción.
// 2. Se calcula el máximo con una sola consulta en la base (no se descarga la tabla).
// Sin cambios de esquema. withCodeRetry se mantiene como segunda red de seguridad.
import type { Prisma } from '@prisma/client'

export const SERIES = {
  pedido: { table: 'Order', column: 'number', prefix: 'PED-', pad: 4 },
  cotizacion: { table: 'Quotation', column: 'number', prefix: 'COT-', pad: 4 },
  compra: { table: 'PurchaseOrder', column: 'number', prefix: 'OC-', pad: 4 },
  cliente: { table: 'Customer', column: 'code', prefix: 'C', pad: 3 },
  interaccion: { table: 'Interaction', column: 'code', prefix: 'I', pad: 4 },
  pqr: { table: 'CustomerRequest', column: 'code', prefix: 'PQR-', pad: 2 },
  campana: { table: 'Campaign', column: 'code', prefix: 'CMP-', pad: 2 },
  publicacion: { table: 'Publication', column: 'code', prefix: 'P', pad: 2 },
  traslado: { table: 'StockTransfer', column: 'number', prefix: 'TR-', pad: 4 },
  conteo: { table: 'InventoryCount', column: 'code', prefix: 'CNT-', pad: 4 },
  habeas: { table: 'HabeasRequest', column: 'code', prefix: 'HD-', pad: 4 },
} as const

export type Serie = keyof typeof SERIES

type Tx = Pick<Prisma.TransactionClient, '$queryRawUnsafe'>

/** Expresión regular (PostgreSQL) que reconoce los códigos de la serie y captura el número. */
export function seriePattern(serie: Serie): string {
  const { prefix } = SERIES[serie]
  return `^${prefix.replace(/[-]/g, '\\-')}([0-9]+)$`
}

export function formatCode(serie: Serie, n: number): string {
  const { prefix, pad } = SERIES[serie]
  return `${prefix}${String(n).padStart(pad, '0')}`
}

/**
 * Siguiente código de la serie. DEBE llamarse con el cliente de una transacción interactiva
 * (prisma.$transaction(async (tx) => …)) y crear el registro en esa misma transacción.
 * Varias llamadas en la misma transacción devuelven números seguidos (cada una ve lo que la anterior insertó).
 */
export async function nextSerial(tx: Tx, serie: Serie): Promise<string> {
  const { table, column } = SERIES[serie]
  await tx.$queryRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext($1))::text AS ok`, `cs360:consecutivo:${serie}`)
  const rows = await tx.$queryRawUnsafe<{ max: bigint | number | null }[]>(
    `SELECT MAX(CAST(substring("${column}" FROM $1) AS BIGINT)) AS max FROM "${table}" WHERE "${column}" ~ $1`,
    seriePattern(serie),
  )
  const max = Number(rows[0]?.max ?? 0)
  return formatCode(serie, max + 1)
}

/**
 * Crea un registro con el siguiente código de la serie en su propia transacción:
 *   createWithSerial('cliente', (code, tx) => tx.customer.create({ data: { code, … } }))
 */
export async function createWithSerial<T>(serie: Serie, fn: (code: string, tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  const { prisma } = await import('@/lib/db')
  const { withCodeRetry } = await import('@/lib/api')
  return withCodeRetry(() => prisma.$transaction(async (tx) => fn(await nextSerial(tx, serie), tx)))
}
