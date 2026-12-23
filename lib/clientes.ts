// Reglas compartidas al registrar y editar clientes del CRM.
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
