// Reglas compartidas al registrar y editar clientes del CRM.
import { z } from 'zod'
import { optText, reqText } from '@/lib/api'
import { prisma } from '@/lib/db'

const clean = (s?: string | null) => (s ?? '').trim().replace(/\s+/g, ' ')
/** Mismo nombre sin distinguir mayúsculas ni tildes. */
const sameName = (a?: string | null, b?: string | null) => clean(a).localeCompare(clean(b), 'es', { sensitivity: 'base' }) === 0
const digits = (s?: string | null) => (s ?? '').replace(/\D/g, '')

/** Otro cliente con el mismo nombre, correo o teléfono. Al editar, `exceptId` es el propio cliente. */
export async function findDuplicateCustomer(d: { name?: string | null; email?: string | null; phone?: string | null }, exceptId?: string) {
  const existing = await prisma.customer.findMany({
    where: { deletedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { code: true, name: true, phone: true, email: true },
  })
  const phone = digits(d.phone)
  return existing.find(
    (c) =>
      (d.name && sameName(c.name, d.name)) ||
      (d.email && c.email && c.email.toLowerCase() === d.email) ||
      (phone.length >= 7 && c.phone && !c.phone.includes('*') && digits(c.phone).endsWith(phone.slice(-10))),
  )
}

export const vehicleSchema = z.object({
  make: reqText('La marca', 60),
  model: reqText('El modelo', 60, 1),
  year: z.coerce.number({ error: 'Año inválido.' }).int({ message: 'Año inválido.' }).min(1950, { message: 'Año inválido.' }).max(new Date().getFullYear() + 1, { message: 'Año inválido.' }).optional(),
  engine: optText(60),
  plate: optText(10),
  notes: optText(300),
})

const MAX_VEHICLES = 50
const plateKey = (p?: string | null) => p?.toUpperCase().replace(/[\s-]/g, '') || null

/** Agrega un vehículo a un cliente, sin repetir la placa. Quien llama ya verificó que puede hacerlo. */
export async function addVehicle(customerId: string, d: z.infer<typeof vehicleSchema>, source: 'crm' | 'portal'): Promise<{ id: string } | { error: string }> {
  const plate = plateKey(d.plate)
  const current = await prisma.customerVehicle.findMany({ where: { customerId }, select: { plate: true } })
  if (current.length >= MAX_VEHICLES) return { error: `Se permiten hasta ${MAX_VEHICLES} vehículos por cliente.` }
  if (plate && current.some((v) => plateKey(v.plate) === plate)) return { error: `Ya hay un vehículo registrado con la placa ${plate}.` }
  return prisma.customerVehicle.create({
    data: { customerId, make: d.make, model: d.model, year: d.year ?? null, engine: d.engine ?? null, plate, notes: d.notes ?? null, sourceFile: source },
    select: { id: true },
  })
}
