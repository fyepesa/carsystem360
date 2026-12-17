// Aprovisionamiento de una empresa aprobada:
//   1. Crea su esquema de PostgreSQL y todas las tablas, en UNA transacción (si algo falla, no queda nada a medias).
//   2. Activa RLS y quita el acceso de los roles de la API de Supabase (anon/authenticated) al esquema.
//   3. Carga lo mínimo para operar: roles, permisos, parámetros, datos del emisor y el usuario administrador.
//   4. Registra el correo del administrador en el directorio de inicio de sesión.
import type { Company } from '@prisma/client'
import { basePrisma, clientForSchema, forgetCompanyCache, isTenantSchema } from '@/lib/plataforma/tenancy'
import { TENANT_DDL } from '@/lib/plataforma/ddl.generated'
import { PERMISSIONS, PERMISSION_CODES, ROLES, ROLE_CODES, ROLE_PERMISSIONS } from '@/lib/rbac'
import { EMPRESA_KEY } from '@/lib/contabilidad/config'

export class ProvisionError extends Error {}

export async function schemaExists(schema: string): Promise<boolean> {
  const rows = await basePrisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM information_schema.schemata WHERE schema_name = ${schema}`
  return (rows[0]?.n ?? 0) > 0
}

/** Crea el esquema y las tablas. Idempotente: si el esquema ya tiene tablas, no hace nada. */
export async function createTenantSchema(schema: string): Promise<'creado' | 'existente'> {
  if (!isTenantSchema(schema)) throw new ProvisionError(`Nombre de esquema no válido: ${schema}`)
  const existing = await basePrisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = ${schema}`
  if ((existing[0]?.n ?? 0) > 0) return 'existente'
  await basePrisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe(`CREATE SCHEMA IF NOT EXISTS "${schema}"`)
      await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`)
      for (const stmt of TENANT_DDL) await tx.$executeRawUnsafe(stmt)
      // Defensa adicional: el esquema no se expone por la API de datos de Supabase y cada tabla tiene RLS.
      const tables = await tx.$queryRaw<{ t: string }[]>`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ${schema} AND table_type = 'BASE TABLE'`
      for (const { t } of tables) await tx.$executeRawUnsafe(`ALTER TABLE "${schema}"."${t.replace(/"/g, '')}" ENABLE ROW LEVEL SECURITY`)
      const apiRoles = await tx.$queryRaw<{ r: string }[]>`SELECT rolname AS r FROM pg_roles WHERE rolname IN ('anon', 'authenticated')`
      for (const { r } of apiRoles) await tx.$executeRawUnsafe(`REVOKE ALL ON SCHEMA "${schema}" FROM ${r}`)
    },
    { timeout: 120_000, maxWait: 20_000 },
  )
  return 'creado'
}

/** Datos mínimos para que la empresa opere (idempotente). */
export async function seedTenant(c: Company): Promise<{ adminUserId: string }> {
  const db = clientForSchema(c.schemaName)
  for (const code of ROLE_CODES) {
    const r = ROLES[code]
    await db.role.upsert({ where: { code }, update: {}, create: { code, name: r.name, description: r.description, isStaff: r.isStaff } })
  }
  for (const code of PERMISSION_CODES) {
    const p = PERMISSIONS[code]
    await db.permission.upsert({ where: { code }, update: {}, create: { code, module: p.module, description: p.description } })
  }
  await db.rolePermission.createMany({
    data: ROLE_CODES.flatMap((roleCode) => ROLE_PERMISSIONS[roleCode].map((permissionCode) => ({ roleCode, permissionCode }))),
    skipDuplicates: true,
  })
  const responsableIva = c.taxResponsibility !== 'NO_RESPONSABLE_IVA'
  const settings: [string, string, string][] = [
    ['empresa.nombre', c.tradeName || c.legalName, 'Nombre de la empresa'],
    ['empresa.ciudad', c.city, 'Sede principal'],
    ['moneda', 'COP', 'Moneda del sistema'],
    ['zona_horaria', 'America/Bogota', 'Zona horaria'],
    ['impuestos.iva', responsableIva ? '19' : '0', 'Tarifa de IVA (%)'],
    ['cotizaciones.vigencia_dias', '15', 'Vigencia por defecto de una cotización'],
    ['privacidad.correo', c.email, 'Correo para consultas y reclamos de datos personales'],
    [
      EMPRESA_KEY,
      JSON.stringify({
        razonSocial: c.legalName,
        nit: c.documentNumber.replace(/\D/g, ''),
        dv: c.verificationDigit ?? '0',
        personType: c.personType,
        vatRegime: responsableIva ? 'RESPONSABLE_IVA' : 'NO_RESPONSABLE_IVA',
        responsabilidades: c.taxResponsibility === 'GRAN_CONTRIBUYENTE' ? 'O-13' : 'R-99-PN',
        direccion: c.address,
        municipio: c.city,
        codigoMunicipio: '',
        email: c.email,
        telefono: c.phone,
        esAgenteRetencion: false,
        esGranContribuyente: c.taxResponsibility === 'GRAN_CONTRIBUYENTE',
        esAutorretenedor: false,
        esAgenteReteIca: false,
      }),
      'Datos del emisor para la factura electrónica (tomados del registro)',
    ],
  ]
  for (const [key, value, description] of settings) await db.systemSetting.upsert({ where: { key }, update: {}, create: { key, value, description } })

  if (!c.adminPasswordHash) {
    const u = await db.user.findUnique({ where: { email: c.adminEmail }, select: { id: true } })
    if (!u) throw new ProvisionError('La solicitud ya no tiene la contraseña del administrador.')
    return { adminUserId: u.id }
  }
  const admin = await db.user.upsert({
    where: { email: c.adminEmail },
    update: {},
    create: { name: c.adminName, email: c.adminEmail, password: c.adminPasswordHash, phone: c.phone, roleCode: 'ADMIN' },
    select: { id: true },
  })
  await db.auditLog.create({ data: { userId: admin.id, userName: c.adminName, action: 'CREAR_EMPRESA', entity: 'Company', entityId: c.id, details: { code: c.code } } })
  return { adminUserId: admin.id }
}

/** Aprueba y aprovisiona. Lo llama el administrador de la plataforma desde Usuarios y Roles › Empresas. */
export async function provisionCompany(companyId: string, reviewer: { id: string; name: string }, modules: string[]): Promise<Company> {
  const c = await basePrisma.company.findUnique({ where: { id: companyId } })
  if (!c) throw new ProvisionError('La solicitud no existe.')
  if (c.isPrincipal) throw new ProvisionError('La empresa principal no se aprovisiona.')
  if (c.status !== 'PENDIENTE') throw new ProvisionError('Solo se aprueban solicitudes radicadas (pendientes).')
  const owner = await basePrisma.userDirectory.findUnique({ where: { email: c.adminEmail } })
  const principalUser = await basePrisma.user.findUnique({ where: { email: c.adminEmail }, select: { id: true } })
  if ((owner && owner.companyId !== c.id) || principalUser) {
    throw new ProvisionError(`El correo ${c.adminEmail} ya pertenece a otro usuario de la plataforma. Pida corrección al solicitante.`)
  }

  await createTenantSchema(c.schemaName)
  await seedTenant(c)
  await basePrisma.userDirectory.upsert({ where: { email: c.adminEmail }, update: { companyId: c.id }, create: { email: c.adminEmail, companyId: c.id } })
  const done = await basePrisma.company.update({
    where: { id: c.id },
    data: {
      status: 'APROBADA',
      modules,
      provisionedAt: new Date(),
      reviewedAt: new Date(),
      reviewedById: reviewer.id,
      reviewedByName: reviewer.name,
      statusReason: null,
      adminPasswordHash: null, // ya quedó en la tabla de usuarios de la empresa
      events: { create: { action: 'APROBAR', userId: reviewer.id, userName: reviewer.name, details: { modulos: modules, esquema: c.schemaName } } },
    },
  })
  forgetCompanyCache()
  return done
}
