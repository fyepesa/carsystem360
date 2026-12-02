import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { optDate, optText, parseBody, reqText, serverError } from '@/lib/api'
import { ROUTE_SHIFTS } from '@/lib/catalogs'

export const dynamic = 'force-dynamic'

const schema = z
  .object({
    name: reqText('El nombre de la ruta', 80, 3),
    date: optDate('Fecha'),
    shift: z.enum(ROUTE_SHIFTS, { error: 'Seleccione la jornada.' }),
    departure: reqText('El punto de salida', 120, 3),
    courier: optText(80),
  })
  .superRefine((d, ctx) => {
    if (!d.date) ctx.addIssue({ code: 'custom', message: 'La fecha es obligatoria.', path: ['date'] })
  })

/** Programa una ruta de entregas (logistics.manage). */
export async function POST(req: Request) {
  const g = await apiGuard('logistics.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const route = await prisma.deliveryRoute.create({
      data: { name: d.name, date: d.date as Date, shift: d.shift, departure: d.departure, courier: d.courier ?? null, status: 'PROGRAMADA' },
      select: { id: true },
    })
    await audit(g.user, 'CREAR_RUTA', 'DeliveryRoute', route.id, { nombre: d.name, jornada: d.shift })
    return NextResponse.json({ message: `Ruta "${d.name}" programada.` }, { status: 201 })
  } catch (e) {
    return serverError('Error creando ruta de entrega', e)
  }
}
