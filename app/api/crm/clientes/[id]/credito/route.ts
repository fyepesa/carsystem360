import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'

export const dynamic = 'force-dynamic'

// Vacío = sin cupo (solo se vigila la cartera vencida). El formulario envía texto.
const amount = z
  .union([z.string(), z.number()])
  .optional()
  .transform((v, ctx) => {
    if (v === undefined || v === '') return null
    const n = Number(String(v).replace(/[^\d.]/g, ''))
    if (!Number.isFinite(n) || n < 0 || n > 10_000_000_000) {
      ctx.addIssue({ code: 'custom', message: 'El cupo debe ser un valor entre 0 y 10.000 millones.' })
      return z.NEVER
    }
    return Math.round(n * 100) / 100
  })

const schema = z.object({
  creditLimit: amount,
  creditDays: z.coerce.number({ error: 'El plazo debe ser un número de días.' }).int().min(0).max(180, { message: 'El plazo máximo es de 180 días.' }),
})

/** Define el cupo y el plazo de crédito de un cliente (credit.manage: Gerencia y Administrador). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('credit.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const c = await prisma.customer.findFirst({ where: { id, deletedAt: null }, select: { id: true, code: true, creditLimit: true, creditDays: true } })
    if (!c) return badRequest('El cliente no existe.', 404)
    const paymentTerms = d.creditDays === 0 ? 'Contado' : `Crédito ${d.creditDays} días`
    await prisma.customer.update({ where: { id }, data: { creditLimit: d.creditLimit, creditDays: d.creditDays, paymentTerms } })
    await audit(g.user, 'CAMBIAR_CREDITO_CLIENTE', 'Customer', id, {
      codigo: c.code,
      cupoAntes: c.creditLimit === null ? null : Number(c.creditLimit), cupo: d.creditLimit,
      plazoAntes: c.creditDays, plazo: d.creditDays,
    })
    return NextResponse.json({ message: `Crédito de ${c.code} actualizado: ${paymentTerms}${d.creditLimit !== null ? `, cupo ${d.creditLimit.toLocaleString('es-CO')}` : ', sin cupo definido'}.` })
  } catch (e) {
    return serverError('Error actualizando el crédito del cliente', e)
  }
}
