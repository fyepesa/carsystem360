// Registro de empresas en tres pasos (Vercel limita cada petición a ~4,5 MB):
//   1. crearSolicitud: datos del formulario → Company en BORRADOR + clave temporal para subir documentos.
//   2. subirDocumento: un documento por petición (PDF/JPG/PNG, máx. 4 MB), validado por su firma.
//   3. radicar: verifica que estén los documentos obligatorios → PENDIENTE y avisa al administrador.
// Si el administrador pide correcciones (EN_CORRECCION) se genera una clave nueva y se repiten los pasos 2-3.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import bcrypt from 'bcryptjs'
import type { Company } from '@prisma/client'
import { basePrisma } from '@/lib/plataforma/tenancy'
import { emailInUse } from '@/lib/plataforma/directorio'
import { DEFAULT_MODULES } from '@/lib/rbac'
import { POLITICA_VERSION } from '@/lib/privacidad-rules'
import {
  RESERVED_SLUGS,
  baseSlug,
  documentRequirements,
  fileError,
  missingDocuments,
  safeFileName,
  schemaFromSlug,
  sniffMime,
  type DocumentKind,
  type RegistroInput,
} from '@/lib/plataforma/registro-rules'
import { avisarAdministradores, avisarSolicitante } from '@/lib/plataforma/avisos'

export class RegistroError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

const TOKEN_HOURS = 72

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function newUploadToken(): { token: string; hash: string; expires: Date } {
  const token = randomBytes(32).toString('base64url')
  return { token, hash: hashToken(token), expires: new Date(Date.now() + TOKEN_HOURS * 3_600_000) }
}

async function uniqueSlug(name: string): Promise<string> {
  const base = baseSlug(name)
  for (let i = 1; i < 50; i++) {
    const slug = i === 1 && !RESERVED_SLUGS.has(base) ? base : `${base}-${i}`
    const taken = await basePrisma.company.findFirst({ where: { OR: [{ slug }, { schemaName: schemaFromSlug(slug) }] }, select: { id: true } })
    if (!taken) return slug
  }
  throw new RegistroError('No fue posible asignar un identificador a la empresa. Cambie el nombre comercial.', 409)
}

async function nextCompanyCode(): Promise<string> {
  const rows = await basePrisma.$queryRawUnsafe<{ max: number | null }[]>(
    `SELECT MAX(CAST(substring(code FROM '^EMP-([0-9]+)$') AS INT)) AS max FROM "Company" WHERE code ~ '^EMP-[0-9]+$'`,
  )
  return `EMP-${String(Number(rows[0]?.max ?? 0) + 1).padStart(4, '0')}`
}

export async function crearSolicitud(d: RegistroInput, ip: string | null): Promise<{ id: string; code: string; token: string }> {
  if (await emailInUse(d.adminEmail)) {
    throw new RegistroError('Ese correo ya está registrado en la plataforma. Use otro o inicie sesión.', 409)
  }
  const dup = await basePrisma.company.findFirst({
    where: { documentType: d.documentType, documentNumber: d.documentNumber, status: { notIn: ['RECHAZADA', 'BORRADOR'] } },
    select: { status: true },
  })
  if (dup) {
    throw new RegistroError(
      dup.status === 'APROBADA' || dup.status === 'SUSPENDIDA'
        ? 'Ya existe una empresa registrada con ese documento. Pida acceso a su administrador.'
        : 'Ya hay una solicitud en revisión con ese documento.',
      409,
    )
  }
  const slug = await uniqueSlug(d.tradeName || d.legalName)
  const { token, hash, expires } = newUploadToken()
  const chamber = d.chamberIssuedAt ? new Date(`${d.chamberIssuedAt}T12:00:00-05:00`) : null
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const c = await basePrisma.company.create({
        data: {
          code: await nextCompanyCode(),
          slug,
          schemaName: schemaFromSlug(slug),
          kind: d.kind,
          personType: d.personType,
          status: 'BORRADOR',
          legalName: d.legalName,
          tradeName: d.tradeName ?? null,
          documentType: d.documentType,
          documentNumber: d.documentNumber,
          verificationDigit: d.documentType === 'NIT' ? d.verificationDigit ?? null : null,
          ciiu: d.ciiu,
          taxResponsibility: d.taxResponsibility,
          mercantileRegistry: d.mercantileRegistry ?? null,
          chamberIssuedAt: chamber,
          legalRepName: d.legalRepName ?? null,
          legalRepDocType: d.legalRepDocType ?? null,
          legalRepDocNumber: d.legalRepDocNumber ?? null,
          email: d.email,
          phone: d.phone,
          address: d.address,
          city: d.city,
          department: d.department,
          website: d.website ?? null,
          storePlatform: d.storePlatform ?? null,
          modules: DEFAULT_MODULES[d.kind],
          adminName: d.adminName,
          adminEmail: d.adminEmail,
          adminPasswordHash: await bcrypt.hash(d.adminPassword, 10),
          privacyVersion: POLITICA_VERSION,
          acceptedTermsAt: new Date(),
          requestIp: ip,
          uploadTokenHash: hash,
          uploadTokenExpires: expires,
          events: { create: { action: 'CREAR_SOLICITUD', userName: d.adminName, details: { ip, tipo: d.kind, persona: d.personType } } },
        },
        select: { id: true, code: true },
      })
      return { ...c, token }
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002' && attempt < 2) continue
      throw e
    }
  }
  throw new RegistroError('No fue posible crear la solicitud. Intente de nuevo.', 500)
}

/** Verifica la clave temporal de una solicitud (comparación en tiempo constante). */
export async function solicitudConClave(id: string, token: string): Promise<Company> {
  const c = await basePrisma.company.findUnique({ where: { id } })
  const ok =
    !!c?.uploadTokenHash &&
    !!c.uploadTokenExpires &&
    c.uploadTokenExpires > new Date() &&
    timingSafeEqual(Buffer.from(c.uploadTokenHash), Buffer.from(hashToken(token)))
  if (!c || !ok) throw new RegistroError('El enlace para subir documentos no es válido o venció. Inicie el registro de nuevo o pida uno nuevo al administrador.', 403)
  if (c.status !== 'BORRADOR' && c.status !== 'EN_CORRECCION') throw new RegistroError('Esta solicitud ya fue radicada.', 409)
  return c
}

export async function subirDocumento(c: Company, kind: string, fileName: string, bytes: Uint8Array): Promise<{ id: string; kind: DocumentKind }> {
  const reqs = documentRequirements(c.kind, c.personType)
  const req = reqs.find((r) => r.kind === kind)
  if (!req) throw new RegistroError('Ese documento no corresponde a este tipo de registro.')
  const err = fileError(bytes.byteLength, bytes)
  if (err) throw new RegistroError(err)
  const mime = sniffMime(bytes)!
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const doc = await basePrisma.$transaction(async (tx) => {
    // Un archivo por tipo: si lo vuelve a subir, reemplaza el anterior.
    await tx.companyDocument.deleteMany({ where: { companyId: c.id, kind } })
    return tx.companyDocument.create({
      data: { companyId: c.id, kind, fileName: safeFileName(fileName), mimeType: mime, size: bytes.byteLength, sha256, content: Buffer.from(bytes) },
      select: { id: true },
    })
  })
  return { id: doc.id, kind: req.kind }
}

export async function radicar(c: Company): Promise<{ code: string }> {
  const docs = await basePrisma.companyDocument.findMany({ where: { companyId: c.id }, select: { kind: true } })
  const missing = missingDocuments(c.kind, c.personType, docs.map((d) => d.kind))
  if (missing.length) throw new RegistroError(`Faltan documentos obligatorios: ${missing.join(', ')}.`)
  const correccion = c.status === 'EN_CORRECCION'
  await basePrisma.company.update({
    where: { id: c.id },
    data: {
      status: 'PENDIENTE',
      submittedAt: new Date(),
      uploadTokenHash: null,
      uploadTokenExpires: null,
      events: { create: { action: correccion ? 'RADICAR_CORRECCION' : 'RADICAR', userName: c.adminName, details: { documentos: docs.map((d) => d.kind) } } },
    },
  })
  await Promise.allSettled([avisarAdministradores(c, correccion), avisarSolicitante(c, 'RADICADA')])
  return { code: c.code }
}
