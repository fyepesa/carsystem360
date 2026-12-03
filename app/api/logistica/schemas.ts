// Validaciones compartidas de Mapa y rutas. Los formularios envían texto: los números se convierten aquí.
import { z } from 'zod'

export const hhmm = (label: string) =>
  z
    .string()
    .trim()
    .optional()
    .transform((v, ctx) => {
      if (!v) return undefined
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) {
        ctx.addIssue({ code: 'custom', message: `${label}: use el formato HH:MM, p. ej. 08:30.` })
        return z.NEVER
      }
      return v
    })

export const optNumber = (label: string, max: number) =>
  z
    .union([z.string(), z.number()])
    .optional()
    .transform((v, ctx) => {
      if (v === undefined || v === '') return undefined
      const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'))
      if (!Number.isFinite(n) || n < 0 || n > max) {
        ctx.addIssue({ code: 'custom', message: `${label}: debe ser un número entre 0 y ${max}.` })
        return z.NEVER
      }
      return n
    })

export const dayString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'Fecha inválida (AAAA-MM-DD).' })
