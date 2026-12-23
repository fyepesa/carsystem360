import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api'
import { crmScope } from '@/lib/scope'

export const dynamic = 'force-dynamic'

const schema = z.object({
  make: reqText('La marca', 60),
  model: reqText('El modelo', 60, 1),
  year: z.coerce.number({ error: 'Año inválido.' }).int({ message: 'Año inválido.' }).min(1950, { message: 'Año inválido.' }).max(new Date().getFullYear() + 1, { message: 'Año inválido.' }).optional(),
  engine: optText(60),
  plate: optText(10),
  notes: optText(300),
})

/** Registra un vehículo del cliente (crm.create, dentro de la cartera del usuario). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('crm.create')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  const plate = d.plate?.toUpperCase().replace(/[\s-]/g, '') || null
  try {
    const c = await prisma.customer.findFirst({ where: { AND: [{ id }, crmScope(g.user)] }, select: { code: true, vehicles: { select: { plate: true } } } })
    if (!c) return badRequest('El cliente no existe o no está en su cartera.', 404)
    if (plate && c.vehicles.some((v) => v.plate?.toUpperCase().replace(/[\s-]/g, '') === plate)) return badRequest(`El cliente ya tiene un vehículo con placa ${plate}.`, 409)
    const v = await prisma.customerVehicle.create({
      data: { customerId: id, make: d.make, model: d.model, year: d.year ?? null, engine: d.engine ?? null, plate, notes: d.notes ?? null, sourceFile: 'crm' },
      select: { id: true },
    })
    await audit(g.user, 'CREAR_VEHICULO_CLIENTE', 'CustomerVehicle', v.id, { cliente: c.code })
    return NextResponse.json({ message: `Vehículo ${d.make} ${d.model} agregado a ${c.code}.` }, { status: 201 })
  } catch (e) {
    return serverError('Error al agregar vehículo', e)
  }
}
