import type { ActionField } from '@/components/admin/action-dialog'
import { DOCUMENT_LABELS, DOCUMENT_TYPES } from '@/lib/contabilidad/terceros'

const yesNo = [{ value: 'true', label: 'Sí' }, { value: 'false', label: 'No' }]
type TP = { documentType?: string; documentNumber?: string; dv?: string | null; name?: string; personType?: string; vatRegime?: string; isDeclarant?: boolean; isWithholdingAgent?: boolean; isSelfWithholder?: boolean; isLargeTaxpayer?: boolean; isSimpleRegime?: boolean; fiscalResponsibilities?: string | null; email?: string | null; phone?: string | null; address?: string | null; city?: string | null; cityCode?: string | null }

/** Campos completos del formulario de tercero (crear y editar). */
export function thirdPartyFormFields(t: TP = {}): ActionField[] {
  return [
    { name: 'documentType', label: 'Tipo de documento', type: 'select', required: true, defaultValue: t.documentType ?? 'NIT', options: DOCUMENT_TYPES.map((d) => ({ value: d, label: DOCUMENT_LABELS[d] })) },
    { name: 'documentNumber', label: 'Número (sin DV)', required: true, defaultValue: t.documentNumber },
    { name: 'dv', label: 'Dígito de verificación', defaultValue: t.dv ?? '', hint: 'Si lo deja vacío se calcula. Si lo escribe, se valida.' },
    { name: 'name', label: 'Nombre o razón social', required: true, defaultValue: t.name },
    { name: 'personType', label: 'Tipo de persona', type: 'select', required: true, defaultValue: t.personType ?? 'JURIDICA', options: [{ value: 'JURIDICA', label: 'Jurídica' }, { value: 'NATURAL', label: 'Natural' }] },
    { name: 'vatRegime', label: 'IVA', type: 'select', required: true, defaultValue: t.vatRegime ?? 'RESPONSABLE_IVA', options: [{ value: 'RESPONSABLE_IVA', label: 'Responsable de IVA' }, { value: 'NO_RESPONSABLE_IVA', label: 'No responsable de IVA' }] },
    { name: 'isDeclarant', label: 'Declarante de renta', type: 'select', required: true, defaultValue: String(t.isDeclarant ?? true), options: yesNo },
    { name: 'isWithholdingAgent', label: 'Agente de retención', type: 'select', required: true, defaultValue: String(t.isWithholdingAgent ?? false), options: yesNo },
    { name: 'isSelfWithholder', label: 'Autorretenedor', type: 'select', required: true, defaultValue: String(t.isSelfWithholder ?? false), options: yesNo },
    { name: 'isLargeTaxpayer', label: 'Gran contribuyente', type: 'select', required: true, defaultValue: String(t.isLargeTaxpayer ?? false), options: yesNo },
    { name: 'isSimpleRegime', label: 'Régimen simple', type: 'select', required: true, defaultValue: String(t.isSimpleRegime ?? false), options: yesNo },
    { name: 'fiscalResponsibilities', label: 'Responsabilidades RUT', defaultValue: t.fiscalResponsibilities ?? '', placeholder: 'O-13, O-15, R-99-PN' },
    { name: 'email', label: 'Correo (factura electrónica)', type: 'email', defaultValue: t.email ?? '' },
    { name: 'phone', label: 'Teléfono', defaultValue: t.phone ?? '' },
    { name: 'address', label: 'Dirección', defaultValue: t.address ?? '' },
    { name: 'city', label: 'Municipio', defaultValue: t.city ?? '' },
    { name: 'cityCode', label: 'Código DIVIPOLA', defaultValue: t.cityCode ?? '', placeholder: '11001' },
  ]
}

/** Campos mínimos para crear el tercero desde una factura o cuenta por pagar. */
export function quickThirdPartyFields(nameHint?: string): ActionField[] {
  return [
    { name: 'docType', label: 'Tipo de documento del tercero', type: 'select', options: DOCUMENT_TYPES.map((d) => ({ value: d, label: DOCUMENT_LABELS[d] })), placeholder: 'Usar el registrado' },
    { name: 'docNumber', label: 'Número de documento (sin DV)' },
    { name: 'docName', label: 'Nombre o razón social', placeholder: nameHint },
    { name: 'personType', label: 'Tipo de persona', type: 'select', options: [{ value: 'JURIDICA', label: 'Jurídica' }, { value: 'NATURAL', label: 'Natural' }] },
    { name: 'isDeclarant', label: 'Declarante de renta', type: 'select', options: yesNo },
    { name: 'vatRegime', label: 'IVA', type: 'select', options: [{ value: 'RESPONSABLE_IVA', label: 'Responsable' }, { value: 'NO_RESPONSABLE_IVA', label: 'No responsable' }] },
    { name: 'isSelfWithholder', label: 'Autorretenedor', type: 'select', options: yesNo },
    { name: 'isSimpleRegime', label: 'Régimen simple', type: 'select', options: yesNo },
  ]
}
