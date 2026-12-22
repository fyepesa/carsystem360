import { describe, expect, it } from 'vitest'
import {
  baseSlug,
  documentRequirements,
  fileError,
  missingDocuments,
  nitCheckDigit,
  registroSchema,
  schemaFromSlug,
  sniffMime,
} from '../lib/plataforma/registro-rules'
import { DEFAULT_MODULES, MODULE_KEYS, moduleOfPermission, navForRole, permissionsFor, sanitizeModules } from '../lib/rbac'

// Fecha de hoy en Colombia: con la fecha UTC esta prueba fallaba entre las 7 p. m. y la medianoche.
const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' })
const base = {
  legalName: 'Repuestos del Norte S.A.S.',
  documentNumber: '800197268',
  verificationDigit: '4',
  ciiu: '4530',
  taxResponsibility: 'RESPONSABLE_IVA',
  email: 'contacto@norte.test',
  phone: '3001234567',
  address: 'Calle 10 # 20-30',
  city: 'Bello',
  department: 'Antioquia',
  adminName: 'Ana Gómez',
  adminEmail: 'ana@norte.test',
  adminPassword: ['clave', 'de', 'prueba'].join('-'),
  acceptTerms: true,
  acceptPrivacy: true,
}
const empresa = { ...base, kind: 'EMPRESA', personType: 'JURIDICA', documentType: 'NIT', mercantileRegistry: '21-123456-12', chamberIssuedAt: hoy, legalRepName: 'Ana Gómez', legalRepDocType: 'CC', legalRepDocNumber: '43123456' }
const tiendaNatural = { ...base, kind: 'COMERCIO_ELECTRONICO', personType: 'NATURAL', documentType: 'CC', documentNumber: '1037123456', verificationDigit: undefined, storePlatform: 'SHOPIFY' }
const firstError = (r: ReturnType<typeof registroSchema.safeParse>) => (r.success ? null : r.error.issues[0]?.message)

describe('Registro de empresas: documentos según el tipo', () => {
  it('empresa jurídica: RUT, Cámara de Comercio y cédula del representante', () => {
    const req = documentRequirements('EMPRESA', 'JURIDICA').filter((d) => d.required).map((d) => d.kind)
    expect(req).toEqual(['RUT', 'CAMARA_COMERCIO', 'CEDULA_REPRESENTANTE'])
  })
  it('comercio electrónico persona natural: solo el RUT es obligatorio', () => {
    const reqs = documentRequirements('COMERCIO_ELECTRONICO', 'NATURAL')
    expect(reqs.filter((d) => d.required).map((d) => d.kind)).toEqual(['RUT'])
    expect(reqs.some((d) => d.kind === 'CAMARA_COMERCIO')).toBe(false)
    expect(missingDocuments('COMERCIO_ELECTRONICO', 'NATURAL', ['RUT'])).toEqual([])
  })
  it('comercio electrónico persona jurídica pide lo mismo que una empresa', () => {
    expect(missingDocuments('COMERCIO_ELECTRONICO', 'JURIDICA', ['RUT'])).toEqual(['CAMARA_COMERCIO', 'CEDULA_REPRESENTANTE'])
  })
})

describe('Registro de empresas: validación de datos', () => {
  it('acepta una empresa jurídica completa y una tienda de persona natural sin Cámara', () => {
    expect(firstError(registroSchema.safeParse(empresa))).toBeNull()
    expect(firstError(registroSchema.safeParse(tiendaNatural))).toBeNull()
  })
  it('dígito de verificación del NIT (algoritmo DIAN)', () => {
    expect(nitCheckDigit('800197268')).toBe('4')
    expect(nitCheckDigit('899999068')).toBe('1')
    expect(firstError(registroSchema.safeParse({ ...empresa, verificationDigit: '5' }))).toMatch(/dígito de verificación/)
  })
  it('persona jurídica exige NIT y representante legal', () => {
    expect(firstError(registroSchema.safeParse({ ...empresa, documentType: 'CC' }))).toMatch(/NIT/)
    expect(firstError(registroSchema.safeParse({ ...empresa, legalRepName: undefined }))).toMatch(/representante/)
  })
  it('el certificado de Cámara debe tener máximo 30 días', () => {
    const viejo = new Date(Date.now() - 40 * 86_400_000).toISOString().slice(0, 10)
    expect(firstError(registroSchema.safeParse({ ...empresa, chamberIssuedAt: viejo }))).toMatch(/30 días/)
    expect(firstError(registroSchema.safeParse({ ...empresa, chamberIssuedAt: undefined }))).toMatch(/expedición/)
  })
  it('tienda en línea debe decir su plataforma; exige aceptar la política de datos', () => {
    expect(firstError(registroSchema.safeParse({ ...tiendaNatural, storePlatform: undefined }))).toMatch(/plataforma/)
    expect(firstError(registroSchema.safeParse({ ...tiendaNatural, acceptPrivacy: false }))).toMatch(/1581/)
    expect(firstError(registroSchema.safeParse({ ...tiendaNatural, adminPassword: 'corta' }))).toMatch(/10 caracteres/)
  })
})

describe('Registro de empresas: archivos', () => {
  const pdf = new TextEncoder().encode('%PDF-1.7\n...')
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])
  const exe = new TextEncoder().encode('MZ\x90\x00')
  it('reconoce el tipo por la firma, no por la extensión', () => {
    expect(sniffMime(pdf)).toBe('application/pdf')
    expect(sniffMime(png)).toBe('image/png')
    expect(sniffMime(exe)).toBeNull()
    expect(fileError(exe.length, exe)).toMatch(/Formato/)
    expect(fileError(5 * 1024 * 1024, pdf)).toMatch(/4 MB/)
  })
  it('slug y esquema seguros', () => {
    expect(baseSlug('Repuestos Ñandú & Cía. S.A.S.')).toBe('repuestos-nandu-cia-s-a-s')
    expect(schemaFromSlug('mi-tienda')).toBe('t_mi_tienda')
  })
})

describe('Módulos por empresa', () => {
  it('comercio electrónico carga lo de una tienda, sin cotizaciones ni contabilidad; la IA queda apagada', () => {
    const m = DEFAULT_MODULES.COMERCIO_ELECTRONICO
    expect(m).toEqual(expect.arrayContaining(['catalog', 'inventory', 'orders', 'logistics', 'marketing', 'purchasing']))
    expect(m).not.toContain('quotes')
    expect(m).not.toContain('accounting')
    expect(m).not.toContain('ai')
    expect(DEFAULT_MODULES.EMPRESA).toContain('accounting')
  })
  it('todo permiso pertenece a un módulo (salvo el portal del cliente)', () => {
    expect(moduleOfPermission('channels.manage')).toBe('settings')
    expect(moduleOfPermission('channels.operate')).toBe('orders')
    expect(moduleOfPermission('portal.own')).toBeNull()
    expect(sanitizeModules(['quotes', 'inventado'])).toEqual(['dashboard', 'quotes', 'users', 'settings'])
    expect(MODULE_KEYS.length).toBe(16)
  })
  it('un módulo apagado quita sus permisos y su entrada del menú a todos los roles', () => {
    const ctx = { modules: DEFAULT_MODULES.COMERCIO_ELECTRONICO }
    expect(permissionsFor('ADMIN', ctx)).not.toContain('quotes.create')
    expect(permissionsFor('ADMIN', ctx)).not.toContain('accounting.view')
    expect(permissionsFor('ADMIN', ctx)).toContain('channels.manage')
    expect(navForRole('ADMIN', ctx).map((s) => s.key)).not.toContain('quotes')
    expect(permissionsFor('CLIENTE', ctx)).toEqual(['portal.own'])
  })
})
