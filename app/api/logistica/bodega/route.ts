import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api'
import { CAPACITY_KG_KEY, CAPACITY_M3_KEY, DEPOT_KEY, geocode, getCapacity, getDepot } from '@/lib/logistics'
import { optNumber } from '../schemas'

export const dynamic = 'force-dynamic'

const schema = z.object({
  nombre: reqText('El nombre de la bodega', 60, 3),
  direccion: reqText('La dirección de la bodega', 160, 5),
  ciudad: optText(60),
  barrio: optText(60),
  capacidadKg: optNumber('Capacidad del vehículo (kg)', 20000),
  capacidadM3: optNumber('Capacidad del vehículo (m³)', 100),
})

async function save(key: string, value: string, description: string) {
  await prisma.systemSetting.upsert({ where: { key }, update: { value }, create: { key, value, description } })
}

/** Cambia el punto de salida (bodega) y la capacidad del vehículo (logistics.manage). */
export async function PATCH(req: Request) {
  const g = await apiGuard('logistics.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  if (d.capacidadKg !== undefined && d.capacidadKg <= 0) return badRequest('La capacidad en kg debe ser mayor que 0.')
  if (d.capacidadM3 !== undefined && d.capacidadM3 <= 0) return badRequest('La capacidad en m³ debe ser mayor que 0.')

  try {
    const [before, capBefore] = await Promise.all([getDepot(), getCapacity()])
    const geo = await geocode(d.direccion, d.ciudad ?? 'Medellín', d.barrio)
    if (!geo) return badRequest('No se pudo ubicar la dirección. Indique el municipio y el barrio.')
    const depot = { nombre: d.nombre, direccion: d.direccion, lat: geo.point.lat, lng: geo.point.lng }
    await save(DEPOT_KEY, JSON.stringify(depot), 'Punto de salida de las rutas (Mapa y rutas).')
    if (d.capacidadKg !== undefined) await save(CAPACITY_KG_KEY, String(d.capacidadKg), 'Capacidad del vehículo de reparto (kg).')
    if (d.capacidadM3 !== undefined) await save(CAPACITY_M3_KEY, String(d.capacidadM3), 'Capacidad del vehículo de reparto (m³).')
    await audit(g.user, 'CAMBIAR_BODEGA_RUTAS', 'SystemSetting', DEPOT_KEY, { antes: before, ahora: depot, ubicacion: geo.source, capacidadAntes: capBefore, capacidadKg: d.capacidadKg, capacidadM3: d.capacidadM3 })
    const how = geo.source === 'DIRECCION' ? 'ubicada por la dirección' : `ubicada en el centro del ${geo.source === 'BARRIO' ? 'barrio' : 'municipio'} (aproximada)`
    return NextResponse.json({ message: `Bodega actualizada, ${how}.` })
  } catch (e) {
    return serverError('Error guardando la bodega', e)
  }
}
