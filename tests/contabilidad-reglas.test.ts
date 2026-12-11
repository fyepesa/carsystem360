// Reglas contables puras: NIT, partida doble, retenciones, CUFE, resoluciones, informes, cierre y conectores.
import { describe, expect, it } from 'vitest'
import {
  agingBucket, balanceSheet, closingLines, compactLines, computeWithholdings, cufe, incomeStatement, nitDv, periodOf, resolutionStatus, trialBalance, validateEntry,
  type WithholdingRule,
} from '../lib/contabilidad/reglas'
import { PUC_BASE, natureFor, parentOf } from '../lib/contabilidad/puc'
import { TAX_RULES_BASE } from '../lib/contabilidad/impuestos'
import { parseNit, thirdPartySchema } from '../lib/contabilidad/terceros'
import { parseHttpResponse, simulatedProvider, validateDocument, type EInvoiceDocument } from '../lib/integraciones/factura-electronica'
import { alegraPayload, siigoConnector, siigoPayload } from '../lib/integraciones/software-contable'

const UVT = 52374
const rules: WithholdingRule[] = TAX_RULES_BASE.map((t) => ({ code: t.code, kind: t.kind, name: t.name, rate: t.rate, rateNonDeclarant: t.rateNonDeclarant ?? null, baseUvt: t.baseUvt, concept: t.concept, accountCode: t.accountCode, active: t.active ?? true }))
const agent = { isWithholdingAgent: true, isLargeTaxpayer: false }
const declarant = { isDeclarant: true, isSelfWithholder: false, isSimpleRegime: false, vatRegime: 'RESPONSABLE_IVA', personType: 'JURIDICA' }

describe('NIT y terceros', () => {
  it('calcula el dígito de verificación de la DIAN', () => {
    expect(nitDv('800197268')).toBe('4') // DIAN
    expect(nitDv('860002964')).toBe('4')
  })
  it('interpreta NIT con puntos y guion y rechaza un DV equivocado', () => {
    expect(parseNit('800.197.268-4')).toEqual({ number: '800197268', dv: '4' })
    expect(parseNit('800197268-5')).toBeNull()
    expect(parseNit(null)).toBeNull()
  })
  it('el formulario de tercero calcula el DV y no acepta uno incorrecto', () => {
    const ok = thirdPartySchema.safeParse({ documentType: 'NIT', documentNumber: '800197268', name: 'DIAN', isDeclarant: 'false' })
    expect(ok.success && ok.data.dv).toBe('4')
    expect(ok.success && ok.data.isDeclarant).toBe(false)
    expect(thirdPartySchema.safeParse({ documentType: 'NIT', documentNumber: '800197268', dv: '1', name: 'DIAN' }).success).toBe(false)
  })
})

describe('PUC', () => {
  it('cada cuenta tiene a su padre en el plan base', () => {
    const codes = new Set(PUC_BASE.map((a) => a.code))
    for (const a of PUC_BASE) {
      const p = parentOf(a.code)
      if (p) expect(codes.has(p), `${a.code} sin padre ${p}`).toBe(true)
    }
  })
  it('naturaleza por clase y cuentas correctoras', () => {
    expect(natureFor('110505')).toBe('DEBITO')
    expect(natureFor('2408')).toBe('CREDITO')
    expect(natureFor('4175')).toBe('DEBITO')
    expect(natureFor('1592')).toBe('CREDITO')
  })
})

describe('Partida doble', () => {
  it('exige que débitos y créditos cuadren', () => {
    expect(validateEntry([{ accountCode: '110505', debit: 100 }, { accountCode: '4135', credit: 100 }])).toBeNull()
    expect(validateEntry([{ accountCode: '110505', debit: 100 }, { accountCode: '4135', credit: 99.98 }])).toMatch(/no cuadra/)
    expect(validateEntry([{ accountCode: '110505', debit: 100, credit: 100 }, { accountCode: '4135', credit: 0 }])).toMatch(/a la vez/)
  })
  it('agrupa líneas iguales y descarta las de cero', () => {
    const l = compactLines([{ accountCode: '130505', debit: 10, thirdPartyId: 't' }, { accountCode: '130505', debit: 5, thirdPartyId: 't' }, { accountCode: '4135', credit: 0 }])
    expect(l).toEqual([{ accountCode: '130505', debit: 15, credit: 0, thirdPartyId: 't' }])
  })
  it('periodo en hora de Colombia', () => {
    expect(periodOf(new Date('2026-12-01T03:00:00Z'))).toBe('2026-11') // 30-nov 22:00 en Bogotá
  })
})

describe('Retenciones (Decreto 572 de 2025, UVT 2026)', () => {
  it('compras por debajo de 10 UVT no tienen retención', () => {
    expect(computeWithholdings({ concept: 'COMPRAS', base: 10 * UVT - 1, vat: 0, uvt: UVT, payer: agent, payee: declarant, rules, icaAgent: false })).toEqual([])
  })
  it('compras desde 10 UVT: 2,5 % a declarantes y 3,5 % a no declarantes', () => {
    const base = 1_000_000
    const d = computeWithholdings({ concept: 'COMPRAS', base, vat: 190_000, uvt: UVT, payer: agent, payee: declarant, rules, icaAgent: false })
    expect(d).toMatchObject([{ code: 'RF-COMPRAS', amount: 25_000, accountCode: '236540' }])
    const nd = computeWithholdings({ concept: 'COMPRAS', base, vat: 0, uvt: UVT, payer: agent, payee: { ...declarant, isDeclarant: false }, rules, icaAgent: false })
    expect(nd[0].amount).toBe(35_000)
  })
  it('no retiene a autorretenedores ni a régimen simple, ni si la empresa no es agente', () => {
    const args = { concept: 'COMPRAS', base: 2_000_000, vat: 0, uvt: UVT, rules, icaAgent: false }
    expect(computeWithholdings({ ...args, payer: agent, payee: { ...declarant, isSelfWithholder: true } })).toEqual([])
    expect(computeWithholdings({ ...args, payer: agent, payee: { ...declarant, isSimpleRegime: true } })).toEqual([])
    expect(computeWithholdings({ ...args, payer: { isWithholdingAgent: false, isLargeTaxpayer: false }, payee: declarant })).toEqual([])
  })
  it('servicios desde 2 UVT al 4 %, y ReteIVA del 15 % si la empresa es gran contribuyente', () => {
    const r = computeWithholdings({ concept: 'SERVICIOS', base: 200_000, vat: 38_000, uvt: UVT, payer: { isWithholdingAgent: true, isLargeTaxpayer: true }, payee: declarant, rules, icaAgent: false })
    expect(r.map((x) => [x.code, x.amount])).toEqual([['RF-SERVICIOS', 8000], ['RETEIVA', 5700]])
  })
  it('ReteICA solo si está activa y la empresa es agente', () => {
    const ica = rules.map((r) => (r.kind === 'RETEICA' ? { ...r, rate: 0.966, active: true } : r))
    const r = computeWithholdings({ concept: 'COMPRAS', base: 1_000_000, vat: 0, uvt: UVT, payer: agent, payee: declarant, rules: ica, icaAgent: true })
    expect(r.find((x) => x.kind === 'RETEICA')?.amount).toBe(9660)
  })
})

describe('Factura electrónica', () => {
  const base = { number: 'SETP990000001', issueDate: '2026-12-11', issueTime: '10:00:00-05:00', subtotal: 100000, vat: 19000, total: 119000, issuerNit: '900000000', buyerDocument: '222222222222', technicalKey: 'abc', environment: '2' as const }
  it('CUFE: cadena del anexo técnico y SHA-384 de 96 caracteres', () => {
    const r = cufe(base)
    expect(r.source).toBe('SETP9900000012026-12-1110:00:00-05:00100000.000119000.00040.00030.00119000.00900000000222222222222abc2')
    expect(r.cufe).toMatch(/^[0-9a-f]{96}$/)
    expect(cufe({ ...base, total: 119001 }).cufe).not.toBe(r.cufe)
  })
  const doc: EInvoiceDocument = {
    kind: 'FACTURA', number: 'FE1', prefix: 'FE', consecutive: 1, issuedAt: new Date('2026-12-11T15:00:00Z'), paymentForm: 'CONTADO', currency: 'COP', environment: 'PRUEBAS',
    resolution: { number: '18760000001', prefix: 'FE', from: 1, to: 100, validFrom: new Date('2026-01-01'), validTo: new Date('2027-12-31') },
    issuer: { documentType: 'NIT', dianDocumentCode: '31', documentNumber: '900000000', name: 'Emisor', personType: 'JURIDICA', vatRegime: 'RESPONSABLE_IVA' },
    buyer: { documentType: 'CC', dianDocumentCode: '13', documentNumber: '222222222222', name: 'Consumidor final', personType: 'NATURAL', vatRegime: 'NO_RESPONSABLE_IVA' },
    lines: [{ description: 'Pastillas', quantity: 2, unitPrice: 50000, discount: 0, base: 100000, taxRate: 19, taxAmount: 19000 }],
    totals: { subtotal: 100000, discount: 0, taxBase: 100000, vat: 19000, total: 119000 },
  }
  it('el proveedor simulado acepta un documento válido y calcula CUFE y QR', async () => {
    const r = await simulatedProvider.emit(doc)
    expect(r.status).toBe('ACEPTADA')
    expect(r.cufe).toMatch(/^[0-9a-f]{96}$/)
    expect(r.qr).toContain('catalogo-vpfe-hab.dian.gov.co')
  })
  it('rechaza totales que no cuadran, notas sin referencia y crédito sin vencimiento', () => {
    expect(validateDocument({ ...doc, totals: { ...doc.totals, vat: 18000 } }).join(' ')).toMatch(/IVA/)
    expect(validateDocument({ ...doc, kind: 'NOTA_CREDITO' }).join(' ')).toMatch(/referenciar/)
    expect(validateDocument({ ...doc, paymentForm: 'CREDITO' }).join(' ')).toMatch(/vencimiento/)
  })
  it('interpreta la respuesta del proveedor', () => {
    expect(parseHttpResponse(200, { status: 'Aceptado', cufe: 'x', id: 7 })).toMatchObject({ status: 'ACEPTADA', cufe: 'x', providerRef: '7' })
    expect(parseHttpResponse(422, { message: 'Regla FAD06' })).toMatchObject({ status: 'RECHAZADA', message: 'Regla FAD06' })
    expect(parseHttpResponse(503, {}).status).toBe('ERROR')
  })
  it('resolución: vencida, agotada y aviso de rango por agotarse', () => {
    const r = { rangeFrom: 1, rangeTo: 100, nextNumber: 1, validFrom: new Date('2026-01-01'), validTo: new Date('2027-01-01'), active: true }
    const now = new Date('2026-12-11')
    expect(resolutionStatus(r, now)).toMatchObject({ usable: true, remaining: 100 })
    expect(resolutionStatus({ ...r, nextNumber: 95 }, now).warning).toMatch(/Quedan 6/)
    expect(resolutionStatus({ ...r, nextNumber: 101 }, now)).toMatchObject({ usable: false })
    expect(resolutionStatus(r, new Date('2027-02-01')).error).toMatch(/vencida/)
  })
})

describe('Informes y cierre', () => {
  const accounts = PUC_BASE.map((a) => ({ code: a.code, name: a.name, nature: natureFor(a.code), level: a.code.length }))
  const moves = [
    { accountCode: '130505', debit: 119000, credit: 0 },
    { accountCode: '4135', debit: 0, credit: 100000 },
    { accountCode: '2408', debit: 0, credit: 19000 },
    { accountCode: '6135', debit: 60000, credit: 0 },
    { accountCode: '1435', debit: 0, credit: 60000 },
    { accountCode: '1435', debit: 200000, credit: 0 },
    { accountCode: '3105', debit: 0, credit: 200000 },
  ]
  it('balance de prueba acumula hacia las cuentas padre con su naturaleza', () => {
    const r = trialBalance(accounts, [], moves)
    expect(r.find((x) => x.code === '13')?.closing).toBe(119000)
    expect(r.find((x) => x.code === '1')?.closing).toBe(259000)
    expect(r.find((x) => x.code === '4')?.closing).toBe(100000)
  })
  it('resultados y situación financiera cuadran', () => {
    expect(incomeStatement(moves)).toMatchObject({ ingresosOperacionales: 100000, costos: 60000, utilidadBruta: 40000, utilidadNeta: 40000 })
    expect(balanceSheet(moves)).toMatchObject({ activo: 259000, pasivo: 19000, patrimonio: 200000, resultadoEjercicio: 40000, cuadra: true })
  })
  it('el cierre anual cancela resultados y lleva la utilidad a 3605', () => {
    const lines = closingLines([{ accountCode: '4135', balance: -100000 }, { accountCode: '6135', balance: 60000 }, { accountCode: '130505', balance: 119000 }], { pyg: '5905', utilidad: '3605', perdida: '3610' })
    expect(validateEntry(lines)).toBeNull()
    expect(lines.find((l) => l.accountCode === '3605')).toMatchObject({ credit: 40000 })
    expect(lines.some((l) => l.accountCode === '130505')).toBe(false)
  })
  it('edades de cartera', () => {
    const now = new Date('2026-12-11')
    expect(agingBucket(new Date('2026-12-20'), now)).toBe('Por vencer')
    expect(agingBucket(new Date('2026-11-01'), now)).toBe('31-60')
    expect(agingBucket(new Date('2026-01-01'), now)).toBe('Más de 90')
  })
})

describe('Conectores Siigo y Alegra', () => {
  const entry = { type: 'FV', number: 3, date: new Date('2026-12-11T17:00:00Z'), description: 'Factura FE1', lines: [{ accountCode: '130505', debit: 119000, credit: 0, thirdPartyDocument: '900123456' }, { accountCode: '4135', debit: 0, credit: 119000 }] }
  it('Siigo: cuentas PUC con movimiento Debit/Credit y tercero por identificación', () => {
    const p = siigoPayload(entry, 5086)
    expect(p.document).toEqual({ id: 5086 })
    expect(p.items[0]).toMatchObject({ account: { code: '130505', movement: 'Debit' }, customer: { identification: '900123456', branch_office: 0 }, value: 119000 })
    expect(p.items[1]).toMatchObject({ account: { code: '4135', movement: 'Credit' }, value: 119000 })
  })
  it('Alegra: exige mapeo de cuentas y envía debit o credit, nunca ambos', () => {
    expect(alegraPayload(entry, { '130505': 5 }).error).toMatch(/4135/)
    const ok = alegraPayload(entry, { '130505': 5, '4135': 63 }) as { payload: { entries: Record<string, unknown>[] } }
    expect(ok.payload.entries).toEqual([{ id: 5, debit: 119000, description: undefined }, { id: 63, credit: 119000, description: undefined }])
  })
  it('sin credenciales el conector solo prepara la carga', async () => {
    const r = await siigoConnector({} as NodeJS.ProcessEnv).push(entry)
    expect(r).toMatchObject({ ok: true, mode: 'preparado' })
  })
})
