import { NextResponse } from 'next/server'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'
import { addVehicle, vehicleSchema } from '@/lib/clientes'

export const dynamic = 'force-dynamic'

/** El cliente registra un vehículo propio (portal.own). */
export async function POST(req: Request) {
  const g = await apiGuard('portal.own')
  if (!g.ok) return g.response
  if (!g.user.customerId) return badRequest('Su cuenta no está vinculada a una ficha de cliente.', 403)
  const body = await parseBody(req, vehicleSchema)
  if (!body.ok) return body.response
  try {
    const v = await addVehicle(g.user.customerId, body.data, 'portal')
    if ('error' in v) return badRequest(v.error, 409)
    await audit(g.user, 'PORTAL_CREAR_VEHICULO', 'CustomerVehicle', v.id)
    return NextResponse.json({ message: `${body.data.make} ${body.data.model} agregado a sus vehículos.` }, { status: 201 })
  } catch (e) {
    return serverError('Error agregando vehículo del portal', e)
  }
}
