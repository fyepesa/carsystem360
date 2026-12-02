import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'
import { KPI_DEFS } from '@/lib/kpi-rules'
import { KPI_META_PREFIX } from '@/lib/kpis'

export const dynamic = 'force-dynamic'

const schema = z.object({
  meta: z.coerce.number({ error: 'Escriba un número.' }).min(0, { message: 'La meta no puede ser negativa.' }).max(10000),
  motivo: z.string().trim().max(200).optional(),
})

/** Fija la meta de un indicador (kpi.goals: Gerencia y Administración). Queda en SystemSetting y en auditoría. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('kpi.goals')
  if (!g.ok) return g.response
  const { id } = await params
  const def = KPI_DEFS.find((d) => d.id === id)
  if (!def) return badRequest('Indicador desconocido.', 404)
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const { meta, motivo } = body.data
  if (def.unidad === '%' && meta > 100) return badRequest('Un porcentaje no puede ser mayor que 100.')

  try {
    const key = `${KPI_META_PREFIX}${id}`
    const prev = await prisma.systemSetting.findUnique({ where: { key }, select: { value: true } })
    await prisma.systemSetting.upsert({
      where: { key },
      create: { key, value: String(meta), description: `Meta del indicador «${def.nombre}» (${def.unidad})` },
      update: { value: String(meta) },
    })
    await audit(g.user, 'FIJAR_META_KPI', 'SystemSetting', key, { indicador: id, anterior: prev?.value ?? `${def.metaDefault} (por defecto)`, nueva: meta, motivo: motivo ?? null })
    return NextResponse.json({ message: `Meta de «${def.nombre}» actualizada a ${meta}.` })
  } catch (e) {
    return serverError('Error guardando meta', e)
  }
}
