import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'
import { SETTING_RULES, minMarginPct, validateSetting } from '@/lib/settings'
import { OFFER_KEY, launchOffer, segmentDiscounts } from '@/lib/marketing'
import { marginLimits, marginWarning } from '@/lib/marketing-rules'
import type { PermissionCode } from '@/lib/rbac'

export const dynamic = 'force-dynamic'

// Quién cambia cada parámetro: descuentos por segmento y oferta, gerencia y administración (pricing.promotions);
// el resto, marketing. El precio de lista sigue siendo solo de gerencia (catalog.price, en el catálogo).
const PERMISO: Record<string, PermissionCode> = {
  'marketing.roas_umbral': 'marketing.manage',
  'seguimiento.plazo_min': 'marketing.manage',
  'seguimiento.plantilla_A': 'marketing.manage',
  'seguimiento.plantilla_B': 'marketing.manage',
  'email.limite_diario': 'marketing.manage',
  'email.reserva_transaccional': 'marketing.manage',
  'correo.marketing': 'marketing.manage',
  'correo.asesores': 'marketing.manage',
  'precios.descuento_segmento.TALLER': 'pricing.promotions',
  'precios.descuento_segmento.PARTICULAR': 'pricing.promotions',
  [OFFER_KEY]: 'pricing.promotions',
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
    // Textos y listas de correos se guardan tal cual; en los números la coma decimal pasa a punto.
    const literal = d.clave.startsWith('seguimiento.plantilla') || d.clave.startsWith('correo.')
    if (d.clave.startsWith('correo.')) value = value.trim().toLowerCase()
    const invalid = validateSetting(d.clave, literal ? value : value.replace(',', '.'))
    if (invalid) return badRequest(invalid)
    if (!literal) value = value.replace(',', '.')
  }
  try {
    const prev = await prisma.systemSetting.findUnique({ where: { key: d.clave }, select: { value: true } })
    await prisma.systemSetting.upsert({
      where: { key: d.clave },
      create: { key: d.clave, value, description: SETTING_RULES[d.clave]?.label ?? 'Oferta de inauguración (JSON)' },
      update: { value },
    })
    // Aviso de margen: segmento + oferta contra el margen mínimo de cada referencia (no bloquea: la cotización limita sola).
    let aviso: string | null = null
    if (d.clave.startsWith('precios.')) {
      const [seg, offer, margin, products] = await Promise.all([
        segmentDiscounts(), launchOffer(), minMarginPct(),
        prisma.product.findMany({ where: { deletedAt: null, active: true, published: true }, select: { sku: true, price: true, cost: true } }),
      ])
      const total = Math.max(seg.TALLER, seg.PARTICULAR) + (offer?.descuentoPct ?? 0)
      const limits = marginLimits(products.map((p) => ({ sku: p.sku, listPrice: Number(p.price), cost: p.cost === null ? null : Number(p.cost) })), total, margin)
      aviso = marginWarning(limits, total, margin)
    }
    await audit(g.user, 'CAMBIAR_PARAMETRO_MARKETING', 'SystemSetting', d.clave, { anterior: prev?.value ?? '(por defecto)', nuevo: value, avisoMargen: aviso })
    const message = aviso ? `Guardado. ${aviso}` : d.clave.startsWith('precios.') ? 'Guardado. Ninguna referencia queda por debajo del margen mínimo.' : 'Guardado.'
    return NextResponse.json({ message, aviso })
  } catch (e) {
    return serverError('Error guardando parámetro de marketing', e)
  }
}
