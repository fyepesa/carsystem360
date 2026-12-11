// Convierte los campos opcionales del formulario (documento del cliente o proveedor) en datos de tercero.
import { thirdPartySchema, type ThirdPartyInput } from '@/lib/contabilidad/terceros'

export function thirdPartyFromForm(d: {
  docType?: string; docNumber?: string; docName?: string; personType?: string; isDeclarant?: boolean; vatRegime?: string; isSelfWithholder?: boolean; isSimpleRegime?: boolean
}, fallbackName: string): { ok: true; data?: ThirdPartyInput } | { ok: false; error: string } {
  if (!d.docType && !d.docNumber) return { ok: true }
  const p = thirdPartySchema.safeParse({
    documentType: d.docType, documentNumber: d.docNumber, name: d.docName || fallbackName, personType: d.personType || undefined,
    vatRegime: d.vatRegime || undefined, isDeclarant: d.isDeclarant, isSelfWithholder: d.isSelfWithholder, isSimpleRegime: d.isSimpleRegime,
  })
  return p.success ? { ok: true, data: p.data } : { ok: false, error: p.error.issues[0]?.message ?? 'Documento inválido.' }
}
