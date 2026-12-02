import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'
import { SETTING_RULES, validateSetting } from '@/lib/settings'
import { OFFER_KEY } from '@/lib/marketing'
import type { PermissionCode } from '@/lib/rbac'

export const dynamic = 'force-dynamic'

// Quién cambia cada parámetro: lo que toca precios es solo de gerencia (catalog.price); el resto, marketing.
const PERMISO: Record<string, PermissionCode> = {
  'marketing.roas_umbral': 'marketing.manage',
  'seguimiento.plazo_min': 'marketing.manage',
  'seguimiento.plantilla_A': 'marketing.manage',
  'seguimiento.plantilla_B': 'marketing.manage',
  'precios.descuento_segmento.TALLER': 'catalog.price',
  'precios.descuento_segmento.PARTICULAR': 'catalog.price',
  [OFFER_KEY]: 'catalog.price',
}

const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { message: 'Fecha inválida (AAAA-MM-DD).' })
const offerSchema = z
  .object({
    codigo: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,20}$/, { message: 'Código de 3 a 20 letras, números o guiones.' }),
    nombre: z.string().trim().min(3).max(60),
    descuentoPct: z.coerce.number().min(0, { message: 'El descuento no puede ser negativo.' }).max(30, { message: 'Máximo 30 %.' }),
    desde: fecha,
    hasta: fecha,
  })
  .refine((o) => o.hasta >= o.desde, { message: 'La fecha final no puede ser anterior a la inicial.', path: ['hasta'] })

const schema = z.object({
  clave: z.string().refine((k) => k in PERMISO, { message: 'Parámetro desconocido.' }),
  valor: z.string().trim().max(500).optional(),
  // Campos de la oferta (cuando clave = precios.oferta_lanzamiento)
  codigo: z.string().optional(), nombre: z.string().optional(), descuentoPct: z.union([z.string(), z.number()]).optional(),
  desde: z.string().optional(), hasta: z.string().optional(),
})

/** Cambia un parámetro del módulo de marketing. Valida el valor, guarda en SystemSetting y deja auditoría. */
export async function PATCH(req: Request) {
  const pre = await apiGuard('marketing.view')
  if (!pre.ok) return pre.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  const g = await apiGuard(PERMISO[d.clave])
  if (!g.ok) return g.response

  let value: string
  if (d.clave === OFFER_KEY) {
    const o = offerSchema.safeParse({ codigo: d.codigo, nombre: d.nombre, descuentoPct: d.descuentoPct, desde: d.desde, hasta: d.hasta })
    if (!o.success) return badRequest(o.error.issues[0]?.message ?? 'Oferta inválida.')
    value = JSON.stringify(o.data)
  } else {
    value = (d.valor ?? '').replace(/\s+$/, '')
    const invalid = validateSetting(d.clave, d.clave.startsWith('seguimiento.plantilla') ? value : value.replace(',', '.'))
    if (invalid) return badRequest(invalid)
    if (!d.clave.startsWith('seguimiento.plantilla')) value = value.replace(',', '.')
  }
  try {
    const prev = await prisma.systemSetting.findUnique({ where: { key: d.clave }, select: { value: true } })
    await prisma.systemSetting.upsert({
      where: { key: d.clave },
      create: { key: d.clave, value, description: SETTING_RULES[d.clave]?.label ?? 'Oferta de inauguración (JSON)' },
      update: { value },
    })
    await audit(g.user, 'CAMBIAR_PARAMETRO_MARKETING', 'SystemSetting', d.clave, { anterior: prev?.value ?? '(por defecto)', nuevo: value })
    return NextResponse.json({ message: 'Parámetro actualizado.' })
  } catch (e) {
    return serverError('Error guardando parámetro de marketing', e)
  }
}
