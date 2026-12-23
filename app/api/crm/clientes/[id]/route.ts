import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, reqText, serverError } from '@/lib/api'
import { CUSTOMER_CHANNELS } from '@/lib/catalogs'
import { findDuplicateCustomer } from '@/lib/clientes'
import { crmScope } from '@/lib/scope'

export const dynamic = 'force-dynamic'

/** Campo editable: ausente = no se toca; vacío = se borra. */
const text = (max: number) => z.string().trim().max(max, { message: `Máximo ${max} caracteres.` }).transform((v) => v || null).optional()

const schema = z.object({
  name: reqText('El nombre o razón social', 120).optional(),
  type: z.enum(['TALLER', 'PARTICULAR'], { error: 'Seleccione el tipo de cliente.' }).optional(),
  contactName: text(120),
  contactRole: text(80),
  documentType: text(20),
  documentNumber: text(30),
  phone: text(30),
  email: z.string().trim().toLowerCase().transform((v) => v || null).refine((v) => !v || z.email().safeParse(v).success, { message: 'Correo inválido.' }).optional(),
  city: text(60),
  zone: text(60),
  address: text(160),
  preferredChannel: z.enum(['', ...CUSTOMER_CHANNELS], { error: 'Canal preferido inválido.' }).transform((v) => v || null).optional(),
  specialty: text(160),
})

/**
 * Edita los datos de contacto de un cliente (crm.edit, dentro de la cartera del usuario).
 * El crédito se cambia en Cartera (credit.manage) y las autorizaciones de datos tienen su propio historial.
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('crm.edit')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const before = await prisma.customer.findFirst({
      where: { AND: [{ id }, crmScope(g.user)] },
      select: {
        code: true, name: true, type: true, contactName: true, contactRole: true, documentType: true, documentNumber: true, phone: true, email: true,
        city: true, zone: true, address: true, preferredChannel: true, specialty: true,
      },
    })
    if (!before) return badRequest('El cliente no existe o no está en su cartera.', 404)
    const changed = (Object.keys(d) as (keyof typeof d)[]).filter((k) => d[k] !== undefined && d[k] !== before[k])
    if (!changed.length) return badRequest('No hay cambios por guardar.')

    // Solo se compara lo que cambió: un cliente que ya compartía teléfono con otro se puede seguir editando.
    const pick = (k: 'name' | 'email' | 'phone') => (changed.includes(k) ? d[k] : undefined)
    const dup = await findDuplicateCustomer({ name: pick('name'), email: pick('email'), phone: pick('phone') }, id)
    if (dup) return badRequest(`Ya existe otro cliente con esos datos: ${dup.code} · ${dup.name}.`, 409)

    await prisma.customer.update({ where: { id }, data: Object.fromEntries(changed.map((k) => [k, d[k]])) })
    // En auditoría queda qué campos cambiaron, no los datos personales.
    await audit(g.user, 'EDITAR_CLIENTE', 'Customer', id, { codigo: before.code, campos: changed })
    return NextResponse.json({ message: `Cliente ${before.code} actualizado.` })
  } catch (e) {
    return serverError('Error al editar cliente', e)
  }
}
