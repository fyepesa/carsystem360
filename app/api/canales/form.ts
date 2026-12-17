// Validación de los formularios de canales (crear y editar). Los campos llegan como texto desde ActionDialog.
import { z } from 'zod'
import { optText } from '@/lib/api'

const yesNo = z.enum(['si', 'no']).optional().transform((v) => (v === undefined ? undefined : v === 'si'))
const buffer = z
  .string()
  .optional()
  .transform((v, ctx) => {
    if (v === undefined || v.trim() === '') return undefined
    const n = Number(v)
    if (!Number.isInteger(n) || n < 0 || n > 1000) {
      ctx.addIssue({ code: 'custom', message: 'El colchón de stock debe ser un número entero entre 0 y 1000.' })
      return z.NEVER
    }
    return n
  })

export const channelFields = {
  name: optText(60),
  storeUrl: optText(200),
  warehouseId: optText(40),
  stockBuffer: buffer,
  syncPrices: yesNo,
  pricesIncludeTax: yesNo,
  status: z.enum(['ACTIVO', 'INACTIVO']).optional(),
  // Shopify: token fijo (app personalizada antigua) o Client ID + Client secret (app del Dev Dashboard).
  accessToken: optText(200),
  clientId: optText(200),
  clientSecret: optText(200),
  webhookSecret: optText(200),
  // WooCommerce: claves de la API REST.
  consumerKey: optText(200),
  consumerSecret: optText(200),
}
