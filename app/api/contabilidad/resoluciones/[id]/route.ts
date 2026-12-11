import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { parseBody, serverError } from '@/lib/api'
import { boolish } from '@/lib/contabilidad/http'

export const dynamic = 'force-dynamic'

const schema = z.object({ active: boolish, technicalKey: z.string().trim().max(200).optional() })

/** Activa o inactiva una resolución y actualiza su clave técnica (accounting.manage). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('accounting.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  try {
    const data = { ...(body.data.active !== undefined ? { active: body.data.active } : {}), ...(body.data.technicalKey ? { technicalKey: body.data.technicalKey } : {}) }
    const r = await prisma.invoiceResolution.update({ where: { id }, data })
    await audit(g.user, 'EDITAR_RESOLUCION', 'InvoiceResolution', id, { activa: r.active, claveTecnicaActualizada: Boolean(body.data.technicalKey) })
    return NextResponse.json({ message: `Resolución ${r.resolutionNumber} actualizada.` })
  } catch (e) {
    return serverError('Error editando resolución', e)
  }
}
