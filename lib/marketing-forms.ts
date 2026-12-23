// Validación de los formularios de campañas y publicaciones. En una edición: ausente = no se toca; vacío = se borra.
import { z } from 'zod'
import { reqText } from '@/lib/api'
import { POST_FORMATS, POST_NETWORKS } from '@/lib/catalogs'

/** Resultado que informa la red: entero, o vacío si no se tiene. Vacío no es cero. */
export const resultCount = (label: string) =>
  z.union([z.literal('').transform(() => null), z.coerce.number().int().min(0).max(2_000_000_000)], { error: `${label}: escriba un número entero, o deje vacío.` }).optional()

export const editDate = (label: string) =>
  z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, { message: `${label}: fecha inválida.` })
    .transform((v) => (v ? new Date(`${v}T12:00:00-05:00`) : null))
    .refine((d) => !d || !Number.isNaN(d.getTime()), { message: `${label}: fecha inválida.` })
    .optional()

const plan = {
  date: editDate('Fecha').refine((d) => d !== null && d !== undefined, { message: 'La fecha es obligatoria.' }),
  network: z.enum(POST_NETWORKS, { error: 'Seleccione la red.' }),
  format: z.enum(POST_FORMATS, { error: 'Seleccione el formato.' }),
  topic: reqText('El tema', 80, 3),
  text: reqText('El texto', 2200, 3),
  campaignId: z.string().max(40).transform((v) => v || null).optional(),
  paid: z.enum(['Sí', 'No']).transform((v) => v === 'Sí').optional(),
}
export const postSchema = z.object(plan)
export const postEditSchema = z.object({
  ...plan,
  reach: resultCount('El alcance'), likes: resultCount('Me gusta'), comments: resultCount('Comentarios'), shares: resultCount('Compartidos'),
  saves: resultCount('Guardados'), linkClicks: resultCount('Clics'), directMessages: resultCount('Mensajes'),
}).partial()

/** Interacciones = me gusta + comentarios + compartidos + guardados. Sin ningún dato, null. */
export function totalInteractions(p: { likes?: number | null; comments?: number | null; shares?: number | null; saves?: number | null }): number | null {
  const known = [p.likes, p.comments, p.shares, p.saves].filter((n): n is number => typeof n === 'number')
  return known.length ? known.reduce((a, b) => a + b, 0) : null
}
