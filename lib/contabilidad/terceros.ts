// Terceros: vínculo con clientes y proveedores, consumidor final y validación de NIT.
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { nitDv } from '@/lib/contabilidad/reglas'
import { AccountingError } from '@/lib/contabilidad/asientos'

type Tx = Prisma.TransactionClient

export const DOCUMENT_TYPES = ['NIT', 'CC', 'CE', 'PAS', 'NIT_EXT', 'TI', 'PPT', 'PEP'] as const
export const DOCUMENT_LABELS: Record<(typeof DOCUMENT_TYPES)[number], string> = {
  NIT: 'NIT', CC: 'Cédula de ciudadanía', CE: 'Cédula de extranjería', PAS: 'Pasaporte', NIT_EXT: 'NIT de otro país', TI: 'Tarjeta de identidad', PPT: 'Permiso por protección temporal', PEP: 'Permiso especial de permanencia',
}
/** Código del tipo de documento en el anexo técnico de la DIAN. */
export const DIAN_DOC_CODE: Record<string, string> = { CC: '13', TI: '12', CE: '22', NIT: '31', PAS: '41', NIT_EXT: '50', PEP: '47', PPT: '48' }

/** Consumidor final: documento 222222222222 que la DIAN admite cuando el comprador no se identifica. */
export const CONSUMIDOR_FINAL = { documentType: 'CC', documentNumber: '222222222222', name: 'Consumidor final' }

const flag = (d: boolean) => z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]).default(d)

export const thirdPartySchema = z
  .object({
    documentType: z.enum(DOCUMENT_TYPES, { error: 'Tipo de documento inválido.' }),
    documentNumber: z.string().trim().regex(/^[0-9A-Za-z-]{3,20}$/, 'Número de documento inválido (sin puntos ni espacios).'),
    dv: z.string().trim().regex(/^\d?$/, 'Dígito de verificación de un número.').optional(),
    name: z.string().trim().min(2, 'Nombre o razón social obligatorio.').max(200),
    personType: z.enum(['NATURAL', 'JURIDICA']).default('JURIDICA'),
    vatRegime: z.enum(['RESPONSABLE_IVA', 'NO_RESPONSABLE_IVA']).default('RESPONSABLE_IVA'),
    isDeclarant: flag(true),
    isWithholdingAgent: flag(false),
    isSelfWithholder: flag(false),
    isLargeTaxpayer: flag(false),
    isSimpleRegime: flag(false),
    fiscalResponsibilities: z.string().trim().max(120).optional(),
    email: z.string().trim().max(120).optional(),
    phone: z.string().trim().max(40).optional(),
    address: z.string().trim().max(200).optional(),
    city: z.string().trim().max(80).optional(),
    cityCode: z.string().trim().regex(/^(\d{5})?$/, 'Código DIVIPOLA de 5 dígitos.').optional(),
  })
  .transform((v, ctx) => {
    if (v.documentType === 'NIT') {
      const digits = v.documentNumber.replace(/\D/g, '')
      if (digits !== v.documentNumber) ctx.addIssue({ code: 'custom', message: 'El NIT solo lleva números, sin el dígito de verificación.' })
      const dv = nitDv(digits)
      if (v.dv && v.dv !== dv) ctx.addIssue({ code: 'custom', message: `El dígito de verificación del NIT ${digits} es ${dv}, no ${v.dv}.` })
      return { ...v, dv }
    }
    return { ...v, dv: undefined }
  })
export type ThirdPartyInput = z.infer<typeof thirdPartySchema>

/** Interpreta un NIT escrito como «900123456-7» o «900.123.456-7». */
export function parseNit(raw: string | null | undefined): { number: string; dv: string } | null {
  if (!raw) return null
  const m = raw.replace(/[.\s]/g, '').match(/^(\d{5,15})(?:-(\d))?$/)
  if (!m) return null
  const dv = nitDv(m[1])
  if (m[2] && m[2] !== dv) return null
  return { number: m[1], dv }
}

function addRole(roles: string, role: string) {
  const set = new Set(roles.split(',').filter(Boolean))
  set.add(role)
  return [...set].join(',')
}

/** Tercero del cliente; si el cliente no está identificado se usa consumidor final. */
export async function thirdPartyForCustomer(tx: Tx, customerId: string | null, override?: ThirdPartyInput): Promise<string> {
  if (customerId) {
    const linked = await tx.thirdParty.findUnique({ where: { customerId }, select: { id: true } })
    if (linked && !override) return linked.id
    const c = await tx.customer.findUnique({ where: { id: customerId }, select: { name: true, documentType: true, documentNumber: true, email: true, phone: true, address: true, city: true, type: true } })
    if (!c) throw new AccountingError('El cliente no existe.', 404)
    const docType = override?.documentType ?? (c.documentType && (DIAN_DOC_CODE[c.documentType] ? c.documentType : null))
    const docNumber = override?.documentNumber ?? c.documentNumber
    if (docType && docNumber) {
      const data = override ?? { documentType: docType, documentNumber: docNumber, dv: docType === 'NIT' ? parseNit(docNumber)?.dv : undefined, name: c.name, personType: c.type === 'TALLER' ? 'JURIDICA' : 'NATURAL' }
      const found = await tx.thirdParty.findUnique({ where: { documentType_documentNumber: { documentType: data.documentType, documentNumber: data.documentNumber } }, select: { id: true, customerId: true, roles: true } })
      if (found) {
        if (found.customerId && found.customerId !== customerId) throw new AccountingError('Ese documento ya pertenece al tercero de otro cliente.')
        await tx.thirdParty.update({ where: { id: found.id }, data: { customerId, roles: addRole(found.roles, 'CLIENTE'), ...(override ? { ...override, dv: override.dv ?? null } : {}) } })
        return found.id
      }
      if (linked) {
        await tx.thirdParty.update({ where: { id: linked.id }, data: { ...data, dv: data.dv ?? null } })
        return linked.id
      }
      const created = await tx.thirdParty.create({
        data: { email: c.email, phone: c.phone, address: c.address, city: c.city, ...data, dv: data.dv ?? null, customerId, roles: 'CLIENTE' },
        select: { id: true },
      })
      return created.id
    }
    if (linked) return linked.id
  }
  const cf = await tx.thirdParty.upsert({
    where: { documentType_documentNumber: { documentType: CONSUMIDOR_FINAL.documentType, documentNumber: CONSUMIDOR_FINAL.documentNumber } },
    update: {},
    create: { ...CONSUMIDOR_FINAL, personType: 'NATURAL', vatRegime: 'NO_RESPONSABLE_IVA', isDeclarant: false, roles: 'CLIENTE' },
    select: { id: true },
  })
  return cf.id
}

/** Tercero del proveedor. Exige NIT o documento: la factura de compra y las retenciones lo necesitan. */
export async function thirdPartyForSupplier(tx: Tx, supplierId: string, override?: ThirdPartyInput): Promise<string> {
  const linked = await tx.thirdParty.findUnique({ where: { supplierId }, select: { id: true } })
  if (linked && !override) return linked.id
  const s = await tx.supplier.findUnique({ where: { id: supplierId }, select: { name: true, taxId: true, email: true, phone: true } })
  if (!s) throw new AccountingError('El proveedor no existe.', 404)
  const nit = parseNit(s.taxId)
  const data = override ?? (nit ? { documentType: 'NIT' as const, documentNumber: nit.number, dv: nit.dv, name: s.name } : null)
  if (!data) throw new AccountingError(`El proveedor ${s.name} no tiene NIT registrado. Indique su documento para crear el tercero.`)
  const found = await tx.thirdParty.findUnique({ where: { documentType_documentNumber: { documentType: data.documentType, documentNumber: data.documentNumber } }, select: { id: true, supplierId: true, roles: true } })
  if (found) {
    if (found.supplierId && found.supplierId !== supplierId) throw new AccountingError('Ese documento ya pertenece al tercero de otro proveedor.')
    await tx.thirdParty.update({ where: { id: found.id }, data: { supplierId, roles: addRole(found.roles, 'PROVEEDOR'), ...(override ? { ...override, dv: override.dv ?? null } : {}) } })
    return found.id
  }
  if (linked) {
    await tx.thirdParty.update({ where: { id: linked.id }, data: { ...data, dv: data.dv ?? null } })
    return linked.id
  }
  const created = await tx.thirdParty.create({ data: { email: s.email, phone: s.phone, ...data, dv: data.dv ?? null, supplierId, roles: 'PROVEEDOR' }, select: { id: true } })
  return created.id
}
