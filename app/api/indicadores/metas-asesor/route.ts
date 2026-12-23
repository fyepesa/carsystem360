import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'
import { isMonth, monthName } from '@/lib/meses'
import { ADVISOR_GOAL_PREFIX, parseGoals, type Goals } from '@/lib/metas'

export const dynamic = 'force-dynamic'

const amount = z.union([z.literal(''), z.coerce.number()], { error: 'Las metas deben ser números.' })
  .refine((v) => v === '' || (Number.isFinite(v) && v >= 0 && v <= 100_000_000_000), { message: 'Cada meta debe estar entre 0 y 100.000 millones.' })
// Una clave «meta_<código>» por asesor; vacío o cero quita la meta.
const schema = z.object({ mes: z.string().refine(isMonth, { message: 'Mes inválido.' }) }).catchall(amount)

/** Fija las metas de ventas del mes por asesor (kpi.goals). Solo cambia los asesores que vienen en la solicitud. */
export async function PATCH(req: Request) {
  const g = await apiGuard('kpi.goals')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const { mes, ...rest } = body.data as { mes: string } & Record<string, number | ''>
  const entries = Object.entries(rest).filter(([k]) => k.startsWith('meta_')).map(([k, v]) => [k.slice(5), Math.round(Number(v || 0))] as const)
  if (!entries.length) return badRequest('Indique al menos una meta.')

  try {
    const known = await prisma.employee.count({ where: { code: { in: entries.map(([c]) => c) } } })
    if (known !== entries.length) return badRequest('Uno de los asesores no existe.')
    const key = `${ADVISOR_GOAL_PREFIX}${mes}`
    const { before, after } = await prisma.$transaction(async (tx) => {
      // Dos personas que guardan a la vez no se borran los cambios.
      await tx.$queryRawUnsafe('SELECT pg_advisory_xact_lock(hashtext($1))::text AS ok', `cs360:${key}`)
      const before = parseGoals((await tx.systemSetting.findUnique({ where: { key }, select: { value: true } }))?.value)
      const after: Goals = { ...before }
      for (const [code, v] of entries) {
        if (v > 0) after[code] = v
        else delete after[code]
      }
      const value = JSON.stringify(after)
      await tx.systemSetting.upsert({ where: { key }, create: { key, value, description: `Metas de ventas por asesor de ${monthName(mes)}` }, update: { value } })
      return { before, after }
    })
    await audit(g.user, 'FIJAR_METAS_ASESOR', 'SystemSetting', key, { anterior: before, nuevo: after })
    return NextResponse.json({ message: `Metas de ${monthName(mes)} guardadas.` })
  } catch (e) {
    return serverError('Error guardando metas por asesor', e)
  }
}
