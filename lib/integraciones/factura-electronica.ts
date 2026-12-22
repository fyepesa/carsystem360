// Capa de facturación electrónica: CarSystem360 arma el documento y un «proveedor» lo transmite a la DIAN.
//
// La DIAN exige XML UBL 2.1 firmado digitalmente (anexo técnico de la Resolución 000165 de 2023). Firmar y
// transmitir lo hace un proveedor tecnológico autorizado o el facturador gratuito de la DIAN; por eso aquí se
// define una interfaz y dos implementaciones:
//   - simulado (por defecto): valida el documento, calcula el CUFE con SHA-384 y lo marca ACEPTADA sin enviar
//     nada. Sirve para operar y probar el flujo completo antes de contratar el proveedor.
//   - http: envía el documento canónico (JSON) a la API del proveedor (EINVOICE_API_URL + EINVOICE_API_TOKEN).
//     Cada proveedor tiene su propio formato: el adaptador de respuesta está en parseHttpResponse.
// Las credenciales viven solo en variables de entorno de Vercel, nunca en la base de datos ni en el código.
import { bogotaStamp, cufe, qrText, round2 } from '@/lib/contabilidad/reglas'
import type { IntegrationEnv } from '@/lib/plataforma/tenancy'

export interface EInvoiceParty {
  documentType: string
  dianDocumentCode: string
  documentNumber: string
  dv?: string | null
  name: string
  personType: string
  vatRegime: string
  fiscalResponsibilities?: string | null
  email?: string | null
  address?: string | null
  city?: string | null
  cityCode?: string | null
}

export interface EInvoiceDocument {
  kind: 'FACTURA' | 'NOTA_CREDITO' | 'NOTA_DEBITO'
  number: string
  prefix: string
  consecutive: number
  issuedAt: Date
  dueDate?: Date | null
  paymentForm: 'CONTADO' | 'CREDITO'
  paymentMeans?: string | null
  currency: 'COP'
  environment: 'PRUEBAS' | 'PRODUCCION'
  resolution?: { number: string; prefix: string; from: number; to: number; validFrom: Date; validTo: Date } | null
  technicalKey?: string | null
  issuer: EInvoiceParty
  buyer: EInvoiceParty
  lines: { code?: string | null; description: string; quantity: number; unitPrice: number; discount: number; base: number; taxRate: number; taxAmount: number }[]
  totals: { subtotal: number; discount: number; taxBase: number; vat: number; total: number }
  reference?: { number: string; cufe?: string | null; issueDate: Date; concept: string; reason: string } | null
  notes?: string | null
}

export interface EInvoiceResult {
  status: 'ACEPTADA' | 'RECHAZADA' | 'ERROR' | 'PENDIENTE'
  cufe?: string
  qr?: string
  providerRef?: string
  message: string
}

export interface EInvoiceProvider {
  id: string
  label: string
  /** true si envía a la DIAN de verdad */
  live: boolean
  emit(doc: EInvoiceDocument): Promise<EInvoiceResult>
}

/** Validaciones mínimas del documento antes de enviarlo (las mismas para cualquier proveedor). */
export function validateDocument(doc: EInvoiceDocument): string[] {
  const errors: string[] = []
  if (!doc.issuer.documentNumber || doc.issuer.documentType !== 'NIT') errors.push('El emisor debe tener NIT (Contabilidad › Parametrización › Empresa).')
  if (!doc.buyer.documentNumber) errors.push('El adquiriente no tiene documento.')
  if (doc.lines.length === 0) errors.push('El documento no tiene líneas.')
  const base = round2(doc.lines.reduce((s, l) => s + l.base, 0))
  const vat = round2(doc.lines.reduce((s, l) => s + l.taxAmount, 0))
  if (Math.abs(base - doc.totals.taxBase) >= 0.01) errors.push(`La base de las líneas (${base}) no coincide con el total (${doc.totals.taxBase}).`)
  if (Math.abs(vat - doc.totals.vat) >= 0.01) errors.push(`El IVA de las líneas (${vat}) no coincide con el total (${doc.totals.vat}).`)
  if (Math.abs(round2(doc.totals.taxBase + doc.totals.vat) - doc.totals.total) >= 0.01) errors.push('El total no es igual a base + IVA.')
  if (doc.kind === 'FACTURA' && !doc.resolution) errors.push('La factura necesita una resolución de numeración vigente.')
  if (doc.kind !== 'FACTURA' && !doc.reference) errors.push('La nota debe referenciar la factura que corrige.')
  if (doc.paymentForm === 'CREDITO' && !doc.dueDate) errors.push('La venta a crédito necesita fecha de vencimiento.')
  return errors
}

function computeCufe(doc: EInvoiceDocument) {
  const stamp = bogotaStamp(doc.issuedAt)
  const env = doc.environment === 'PRODUCCION' ? '1' : '2'
  // Para notas la DIAN usa CUDE con el PIN del software; en simulación se usa la misma fórmula y una clave de prueba.
  const key = doc.technicalKey || 'CLAVE-TECNICA-SIMULADA'
  const r = cufe({
    number: doc.number, issueDate: stamp.date, issueTime: stamp.time, subtotal: doc.totals.taxBase, vat: doc.totals.vat, total: doc.totals.total,
    issuerNit: doc.issuer.documentNumber, buyerDocument: doc.buyer.documentNumber, technicalKey: key, environment: env,
  })
  const qr = qrText({ number: doc.number, issueDate: stamp.date, issueTime: stamp.time, issuerNit: doc.issuer.documentNumber, buyerDocument: doc.buyer.documentNumber, subtotal: doc.totals.taxBase, vat: doc.totals.vat, total: doc.totals.total, cufe: r.cufe, environment: env })
  return { cufe: r.cufe, qr }
}

export const simulatedProvider: EInvoiceProvider = {
  id: 'simulado',
  label: 'Simulación (no envía a la DIAN)',
  live: false,
  async emit(doc) {
    const errors = validateDocument(doc)
    if (errors.length) return { status: 'RECHAZADA', message: errors.join(' ') }
    const { cufe: c, qr } = computeCufe(doc)
    return { status: 'ACEPTADA', cufe: c, qr, providerRef: `SIM-${doc.number}`, message: 'Simulación: documento válido. No se transmitió a la DIAN.' }
  },
}

/** Interpreta la respuesta del proveedor. Ajuste este mapeo al contrato del proveedor que contrate. */
export function parseHttpResponse(status: number, body: unknown): EInvoiceResult {
  const b = (body ?? {}) as Record<string, unknown>
  const st = String(b.status ?? b.estado ?? '').toUpperCase()
  const ok = status >= 200 && status < 300 && /ACEPT|ACCEPT|VALID|SUCCESS|EXITO/.test(st || 'ACEPT')
  return {
    status: ok ? 'ACEPTADA' : status >= 500 ? 'ERROR' : /PEND|PROCES/.test(st) ? 'PENDIENTE' : 'RECHAZADA',
    cufe: typeof (b.cufe ?? b.CUFE) === 'string' ? String(b.cufe ?? b.CUFE) : undefined,
    qr: typeof (b.qr ?? b.qrData) === 'string' ? String(b.qr ?? b.qrData) : undefined,
    providerRef: b.id != null ? String(b.id) : b.trackId != null ? String(b.trackId) : undefined,
    message: String(b.message ?? b.mensaje ?? (ok ? 'Documento aceptado por el proveedor.' : `El proveedor respondió ${status}.`)).slice(0, 500),
  }
}

export function httpProvider(url: string, token: string): EInvoiceProvider {
  return {
    id: 'http',
    label: 'Proveedor tecnológico (API)',
    live: true,
    async emit(doc) {
      const errors = validateDocument(doc)
      if (errors.length) return { status: 'RECHAZADA', message: errors.join(' ') }
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Idempotency-Key': doc.number },
          body: JSON.stringify(doc),
          signal: AbortSignal.timeout(20_000),
        })
        const body = await res.json().catch(() => ({}))
        return parseHttpResponse(res.status, body)
      } catch (e) {
        return { status: 'ERROR', message: `No hubo respuesta del proveedor: ${(e as Error).message}`.slice(0, 300) }
      }
    },
  }
}

/** Proveedor activo según las variables de entorno (EINVOICE_PROVIDER=simulado|http). Use integrationEnv(). */
export function currentProvider(env: IntegrationEnv): EInvoiceProvider {
  const mode = (env.EINVOICE_PROVIDER ?? 'simulado').toLowerCase()
  if (mode === 'http' && env.EINVOICE_API_URL && env.EINVOICE_API_TOKEN) return httpProvider(env.EINVOICE_API_URL, env.EINVOICE_API_TOKEN)
  return simulatedProvider
}

export function providerStatus(env: IntegrationEnv) {
  const mode = (env.EINVOICE_PROVIDER ?? 'simulado').toLowerCase()
  const p = currentProvider(env)
  return {
    id: p.id, label: p.label, live: p.live,
    misconfigured: mode === 'http' && p.id !== 'http' ? 'EINVOICE_PROVIDER=http pero faltan EINVOICE_API_URL o EINVOICE_API_TOKEN: se usa la simulación.' : null,
  }
}
