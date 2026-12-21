// Reglas del registro de empresas (sin base de datos: se prueban en tests/registro-empresa.test.ts).
//
// Tipos de registro:
//  - EMPRESA (ERP completo, venta asesorada): persona jurídica o persona natural comerciante.
//      Documentos: RUT + certificado de Cámara de Comercio (existencia y representación legal, o matrícula
//      mercantil si es persona natural) expedido hace máximo 30 días + cédula del representante o titular.
//  - COMERCIO_ELECTRONICO (tienda en línea): puede ser persona natural o jurídica.
//      Persona natural: solo el RUT es obligatorio (la cédula es opcional).
//      Persona jurídica: los mismos documentos de una empresa.
import { z } from 'zod'

export type CompanyKindCode = 'EMPRESA' | 'COMERCIO_ELECTRONICO'
export type PersonTypeCode = 'JURIDICA' | 'NATURAL'

export const DOCUMENT_KINDS = {
  RUT: 'RUT (Registro Único Tributario)',
  CAMARA_COMERCIO: 'Certificado de Cámara de Comercio',
  CEDULA_REPRESENTANTE: 'Cédula del representante legal',
  CEDULA_TITULAR: 'Cédula del titular',
  CERTIFICACION_BANCARIA: 'Certificación bancaria',
} as const
export type DocumentKind = keyof typeof DOCUMENT_KINDS

export interface DocRequirement {
  kind: DocumentKind
  required: boolean
  hint: string
}

/** Documentos que se piden según el tipo de registro y de persona. */
export function documentRequirements(kind: CompanyKindCode, person: PersonTypeCode): DocRequirement[] {
  const rut: DocRequirement = { kind: 'RUT', required: true, hint: 'Descárguelo actualizado del portal de la DIAN (MUISCA).' }
  const banco: DocRequirement = { kind: 'CERTIFICACION_BANCARIA', required: false, hint: 'Opcional: para conciliar pagos de pasarelas.' }
  const camara = (natural: boolean): DocRequirement => ({
    kind: 'CAMARA_COMERCIO',
    required: true,
    hint: natural ? 'Certificado de matrícula mercantil, expedido hace máximo 30 días.' : 'Certificado de existencia y representación legal, expedido hace máximo 30 días.',
  })
  if (kind === 'COMERCIO_ELECTRONICO' && person === 'NATURAL') {
    return [rut, { kind: 'CEDULA_TITULAR', required: false, hint: 'Opcional, agiliza la verificación de identidad.' }, banco]
  }
  if (person === 'NATURAL') {
    return [rut, camara(true), { kind: 'CEDULA_TITULAR', required: true, hint: 'Ambas caras en un solo archivo.' }, banco]
  }
  return [rut, camara(false), { kind: 'CEDULA_REPRESENTANTE', required: true, hint: 'Ambas caras en un solo archivo.' }, banco]
}

export function missingDocuments(kind: CompanyKindCode, person: PersonTypeCode, present: string[]): DocumentKind[] {
  const have = new Set(present)
  return documentRequirements(kind, person)
    .filter((d) => d.required && !have.has(d.kind))
    .map((d) => d.kind)
}

// ───────────── Archivos ─────────────
// Vercel limita el cuerpo de cada petición a ~4,5 MB: cada documento se sube por separado.
export const MAX_FILE_BYTES = 4 * 1024 * 1024
export const ALLOWED_MIME: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }

/** Tipo real del archivo por su firma (no se confía en la extensión ni en el tipo que dice el navegador). */
export function sniffMime(buf: Uint8Array): string | null {
  if (buf.length >= 5 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46 && buf[4] === 0x2d) return 'application/pdf'
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg'
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return 'image/png'
  return null
}

export function fileError(size: number, buf: Uint8Array): string | null {
  if (size <= 0) return 'El archivo está vacío.'
  if (size > MAX_FILE_BYTES) return 'El archivo supera 4 MB. Comprímalo o escanéelo en menor resolución.'
  if (!sniffMime(buf)) return 'Formato no permitido: suba PDF, JPG o PNG.'
  return null
}

export function safeFileName(name: string): string {
  const clean = name.normalize('NFKD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '_').slice(-80)
  return clean || 'documento'
}

// ───────────── NIT y dígito de verificación (algoritmo de la DIAN) ─────────────
const DV_WEIGHTS = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71]

export function nitCheckDigit(nit: string): string {
  const digits = nit.replace(/\D/g, '')
  let sum = 0
  for (let i = 0; i < digits.length; i++) sum += Number(digits[digits.length - 1 - i]) * DV_WEIGHTS[i]
  const r = sum % 11
  return String(r >= 2 ? 11 - r : r)
}

// ───────────── Datos del formulario ─────────────
const text = (label: string, max: number, min = 2) =>
  z
    .string({ error: `${label} es obligatorio.` })
    .trim()
    .min(min, { message: `${label} es obligatorio.` })
    .max(max, { message: `${label}: máximo ${max} caracteres.` })
const optional = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || undefined)

export const TAX_RESPONSIBILITIES = {
  RESPONSABLE_IVA: 'Responsable de IVA',
  NO_RESPONSABLE_IVA: 'No responsable de IVA',
  REGIMEN_SIMPLE: 'Régimen Simple de Tributación (RST)',
  GRAN_CONTRIBUYENTE: 'Gran contribuyente',
} as const

export const STORE_PLATFORMS = { SHOPIFY: 'Shopify', WOOCOMMERCE: 'WooCommerce', OTRA: 'Otra plataforma', NINGUNA: 'Aún no tengo tienda' } as const

export const PERSON_DOC_TYPES = { CC: 'Cédula de ciudadanía', CE: 'Cédula de extranjería', PPT: 'Permiso por protección temporal', PA: 'Pasaporte' } as const

export const registroSchema = z
  .object({
    kind: z.enum(['EMPRESA', 'COMERCIO_ELECTRONICO'], { error: 'Seleccione el tipo de registro.' }),
    personType: z.enum(['JURIDICA', 'NATURAL'], { error: 'Seleccione si es persona natural o jurídica.' }),
    legalName: text('El nombre o razón social', 160, 3),
    tradeName: optional(120),
    documentType: z.enum(['NIT', 'CC', 'CE', 'PPT', 'PA'], { error: 'Seleccione el tipo de documento.' }),
    documentNumber: z
      .string({ error: 'El número de documento es obligatorio.' })
      .trim()
      .regex(/^[0-9A-Za-z]{5,15}$/, { message: 'Número de documento inválido: solo números (sin puntos ni dígito de verificación).' }),
    verificationDigit: optional(1),
    ciiu: z
      .string({ error: 'El código CIIU es obligatorio.' })
      .trim()
      .regex(/^\d{4}$/, { message: 'Código CIIU inválido: son 4 dígitos (aparece en la casilla 46 del RUT).' }),
    taxResponsibility: z.enum(Object.keys(TAX_RESPONSIBILITIES) as [keyof typeof TAX_RESPONSIBILITIES], { error: 'Seleccione la responsabilidad tributaria.' }),
    mercantileRegistry: optional(30),
    chamberIssuedAt: optional(10),
    legalRepName: optional(120),
    legalRepDocType: optional(4),
    legalRepDocNumber: optional(15),
    email: z.string().trim().toLowerCase().email({ message: 'Correo de la empresa inválido.' }).max(160),
    phone: z.string().trim().regex(/^[0-9+ ()-]{7,20}$/, { message: 'Teléfono inválido.' }),
    address: text('La dirección', 160, 5),
    city: text('La ciudad', 80),
    department: text('El departamento', 60),
    website: optional(200),
    storePlatform: optional(20),
    adminName: text('El nombre del administrador', 120, 3),
    adminEmail: z.string().trim().toLowerCase().email({ message: 'Correo del administrador inválido.' }).max(160),
    adminPassword: z.string().min(10, { message: 'La contraseña debe tener al menos 10 caracteres.' }).max(100),
    acceptTerms: z.literal(true, { error: 'Debe aceptar las condiciones de uso de la plataforma.' }),
    acceptPrivacy: z.literal(true, { error: 'Debe autorizar el tratamiento de datos personales (Ley 1581 de 2012).' }),
  })
  .superRefine((d, ctx) => {
    const issue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message })
    if (d.personType === 'JURIDICA') {
      if (d.documentType !== 'NIT') issue('documentType', 'Una persona jurídica se identifica con NIT.')
      if (!d.legalRepName) issue('legalRepName', 'El nombre del representante legal es obligatorio.')
      if (!d.legalRepDocNumber) issue('legalRepDocNumber', 'El documento del representante legal es obligatorio.')
    }
    if (d.documentType === 'NIT') {
      if (!/^\d{6,10}$/.test(d.documentNumber)) issue('documentNumber', 'El NIT debe tener entre 6 y 10 dígitos, sin dígito de verificación.')
      else if (!d.verificationDigit) issue('verificationDigit', 'Ingrese el dígito de verificación del NIT.')
      else if (d.verificationDigit !== nitCheckDigit(d.documentNumber)) issue('verificationDigit', 'El dígito de verificación no corresponde al NIT. Revíselo en el RUT.')
    }
    const needsChamber = !(d.kind === 'COMERCIO_ELECTRONICO' && d.personType === 'NATURAL')
    if (needsChamber) {
      if (!d.mercantileRegistry) issue('mercantileRegistry', 'El número de matrícula mercantil es obligatorio.')
      // Inicio del día en Colombia: un certificado expedido «hoy» nunca cuenta como fecha futura (antes, con las
      // 12:00, se rechazaba durante la mañana).
      const issued = d.chamberIssuedAt ? new Date(`${d.chamberIssuedAt}T00:00:00-05:00`) : null
      if (!issued || Number.isNaN(issued.getTime())) issue('chamberIssuedAt', 'Indique la fecha de expedición del certificado de Cámara de Comercio.')
      else if (chamberAgeDays(issued) > 30) issue('chamberIssuedAt', 'El certificado de Cámara de Comercio debe tener máximo 30 días de expedido.')
      else if (chamberAgeDays(issued) < 0) issue('chamberIssuedAt', 'La fecha de expedición no puede ser futura.')
    }
    if (d.kind === 'COMERCIO_ELECTRONICO' && !d.storePlatform) issue('storePlatform', 'Indique la plataforma de su tienda en línea.')
    if (d.storePlatform && !(d.storePlatform in STORE_PLATFORMS)) issue('storePlatform', 'Plataforma no reconocida.')
    if (d.website && !/^https?:\/\/[^\s]+\.[^\s]+$/i.test(d.website)) issue('website', 'La dirección de la tienda debe empezar por https://')
    if (d.legalRepDocType && !(d.legalRepDocType in PERSON_DOC_TYPES)) issue('legalRepDocType', 'Tipo de documento del representante no válido.')
  })

export type RegistroInput = z.infer<typeof registroSchema>

export function chamberAgeDays(issued: Date, now = new Date()): number {
  return Math.floor((now.getTime() - issued.getTime()) / 86_400_000)
}

/** Slug y nombre de esquema a partir del nombre comercial (únicos: se agrega sufijo si ya existe). */
export function baseSlug(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30)
    .replace(/-+$/g, '')
  return s.length >= 2 ? s : `empresa-${s || 'x'}`
}

export function schemaFromSlug(slug: string): string {
  return `t_${slug.replace(/-/g, '_')}`
}

export const RESERVED_SLUGS = new Set(['principal', 'admin', 'api', 'public', 'plataforma', 'login', 'registro', 'portal'])
