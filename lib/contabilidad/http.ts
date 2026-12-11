// Utilidades de las rutas API de contabilidad y facturación.
import { z } from 'zod'
import { badRequest, serverError } from '@/lib/api'
import { AccountingError } from '@/lib/contabilidad/asientos'
import { FlowError } from '@/lib/stock'

export function handleAccountingError(context: string, e: unknown) {
  if (e instanceof AccountingError) return badRequest(e.message, e.status)
  if (e instanceof FlowError) return badRequest(e.message, e.status)
  return serverError(context, e)
}

/** Booleano que llega de un <select> («true»/«false») o de JSON. */
export const boolish = z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]).optional()

export const money = (label: string) => z.coerce.number({ error: `${label} debe ser un número.` }).min(0, { message: `${label} no puede ser negativo.` }).max(100_000_000_000)

/** Campos opcionales para crear el tercero desde el mismo formulario (cliente o proveedor sin NIT). */
export const thirdPartyFields = {
  docType: z.string().optional(),
  docNumber: z.string().trim().optional(),
  docName: z.string().trim().optional(),
  personType: z.string().optional(),
  isDeclarant: boolish,
  vatRegime: z.string().optional(),
  isSelfWithholder: boolish,
  isSimpleRegime: boolish,
}
