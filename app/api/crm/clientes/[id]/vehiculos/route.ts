import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'
import { addVehicle, vehicleSchema } from '@/lib/clientes'
import { crmScope } from '@/lib/scope'

export const dynamic = 'force-dynamic'

/** Registra un vehículo del cliente (crm.create, dentro de la cartera del usuario). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('crm.create')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, vehicleSchema)
  if (!body.ok) return body.response
  try {
    const c = await prisma.customer.findFirst({ where: { AND: [{ id }, crmScope(g.user)] }, select: { code: true } })
    if (!c) return badRequest('El cliente no existe o no está en su cartera.', 404)
    const v = await addVehicle(id, body.data, 'crm')
    if ('error' in v) return badRequest(v.error, 409)
    await audit(g.user, 'CREAR_VEHICULO_CLIENTE', 'CustomerVehicle', v.id, { cliente: c.code })
    return NextResponse.json({ message: `Vehículo ${body.data.make} ${body.data.model} agregado a ${c.code}.` }, { status: 201 })
  } catch (e) {
    return serverError('Error al agregar vehículo', e)
  }
}
