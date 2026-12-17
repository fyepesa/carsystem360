// `prisma` despacha cada consulta al esquema de la empresa de la petición (ver lib/plataforma/tenancy.ts).
// Para las tablas de la plataforma (empresas, directorio de usuarios) use `basePrisma`.
import type { PrismaClient } from '@prisma/client'
import { basePrisma, createDispatcher } from '@/lib/plataforma/tenancy'

const g = globalThis as unknown as { __cs360Prisma?: PrismaClient }

export const prisma: PrismaClient = g.__cs360Prisma ?? createDispatcher()
g.__cs360Prisma = prisma

export { basePrisma }
