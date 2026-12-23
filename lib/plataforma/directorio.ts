// Directorio de correos de la plataforma: el inicio de sesión es uno solo para todas las empresas, así que
// un correo solo puede pertenecer a una empresa. Los usuarios de la principal no necesitan fila (si el correo
// no aparece en el directorio, se busca en `public`).
import type { Prisma } from '@prisma/client'
import { basePrisma } from '@/lib/plataforma/tenancy'
import { PRINCIPAL_ID, currentTenant } from '@/lib/plataforma/tenancy'

/** ¿El correo ya está en uso en cualquier empresa o en una solicitud de registro abierta? */
export async function emailInUse(email: string): Promise<boolean> {
  const e = email.trim().toLowerCase()
  const [dir, principal, request] = await Promise.all([
    basePrisma.userDirectory.findUnique({ where: { email: e }, select: { email: true } }),
    basePrisma.user.findUnique({ where: { email: e }, select: { id: true } }),
    basePrisma.company.findFirst({
      where: { adminEmail: e, provisionedAt: null, status: { in: ['PENDIENTE', 'EN_CORRECCION'] } },
      select: { id: true },
    }),
  ])
  return Boolean(dir || principal || request)
}

/** Registra el correo de un usuario nuevo de la empresa actual (no hace nada en la principal). */
export async function registerEmail(email: string, companyId?: string): Promise<void> {
  const id = companyId ?? (await currentTenant()).companyId
  if (id === PRINCIPAL_ID) return
  await basePrisma.userDirectory.upsert({
    where: { email: email.trim().toLowerCase() },
    update: { companyId: id },
    create: { email: email.trim().toLowerCase(), companyId: id },
  })
}

/** Reserva un correo libre para la empresa. Falla con P2002 si otra petición lo tomó antes. */
export async function claimEmail(email: string, companyId: string): Promise<void> {
  await basePrisma.userDirectory.create({ data: { email: email.trim().toLowerCase(), companyId } })
}

/** Libera un correo (p. ej. al suprimir datos de un cliente por habeas data). */
export async function releaseEmail(email: string): Promise<void> {
  await basePrisma.userDirectory.deleteMany({ where: { email: email.trim().toLowerCase() } })
}

export type DirectoryTx = Prisma.TransactionClient
