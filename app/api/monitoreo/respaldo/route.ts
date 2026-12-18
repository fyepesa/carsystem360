import { NextResponse } from 'next/server'
import { z } from 'zod'
import { parseBody, serverError } from '@/lib/api'
import { cronOk } from '@/lib/cron'
import { registrarRespaldo } from '@/lib/monitoreo'

export const dynamic = 'force-dynamic'

const schema = z.object({
  estado: z.enum(['OK', 'FALLIDO']),
  tablas: z.number().int().min(0).max(10_000).optional(),
  filas: z.number().int().min(0).optional(),
  tamanoBytes: z.number().int().min(0).optional(),
  duracionSeg: z.number().int().min(0).max(86_400).optional(),
  detalle: z.string().max(500).optional(),
  ejecucion: z.string().url().max(300).refine((u) => u.startsWith('https://github.com/'), 'Enlace inválido.').optional(),
})

/** El flujo «Respaldo diario» de GitHub Actions informa aquí su resultado (Authorization: Bearer CRON_SECRET). */
export async function POST(req: Request) {
  if (!cronOk(req)) return NextResponse.json({ error: 'No autorizado.' }, { status: 401 })
  const p = await parseBody(req, schema)
  if (!p.ok) return p.response
  try {
    return NextResponse.json(await registrarRespaldo(p.data))
  } catch (e) {
    return serverError('Error registrando el respaldo', e)
  }
}
