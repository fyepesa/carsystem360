// Reglas contables puras (sin base de datos) para poder probarlas con Vitest.
import { createHash } from 'node:crypto'

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

// ───────────── NIT y dígito de verificación ─────────────

const DV_WEIGHTS = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71]

/** Dígito de verificación del NIT (algoritmo de módulo 11 de la DIAN). */
export function nitDv(nit: string): string {
  const digits = nit.replace(/\D/g, '')
  if (!digits || digits.length > 15) throw new Error('NIT inválido.')
  let sum = 0
  for (let i = 0; i < digits.length; i++) sum += Number(digits[digits.length - 1 - i]) * DV_WEIGHTS[i]
  const r = sum % 11
  return String(r >= 2 ? 11 - r : r)
}

// ───────────── Comprobantes ─────────────

export interface EntryLineInput {
  accountCode: string
  debit?: number
  credit?: number
  thirdPartyId?: string | null
  description?: string | null
  taxBase?: number | null
}

/** Valida una partida doble. Devuelve el mensaje de error o null. */
export function validateEntry(lines: EntryLineInput[]): string | null {
  if (lines.length < 2) return 'El comprobante necesita al menos dos líneas.'
  let d = 0
  let c = 0
  for (const [i, l] of lines.entries()) {
    const debit = l.debit ?? 0
    const credit = l.credit ?? 0
    if (!Number.isFinite(debit) || !Number.isFinite(credit) || debit < 0 || credit < 0) return `Línea ${i + 1}: valores inválidos.`
    if (debit > 0 && credit > 0) return `Línea ${i + 1}: una línea no puede tener débito y crédito a la vez.`
    if (debit === 0 && credit === 0) return `Línea ${i + 1}: la línea no tiene valor.`
    d += debit
    c += credit
  }
  if (Math.abs(round2(d) - round2(c)) >= 0.01) return `El comprobante no cuadra: débitos ${round2(d).toFixed(2)} y créditos ${round2(c).toFixed(2)}.`
  return null
}

/** Agrupa líneas con la misma cuenta, tercero y sentido, y descarta las de valor cero. */
export function compactLines(lines: EntryLineInput[]): EntryLineInput[] {
  const out = new Map<string, EntryLineInput>()
  for (const l of lines) {
    const debit = round2(l.debit ?? 0)
    const credit = round2(l.credit ?? 0)
    if (debit === 0 && credit === 0) continue
    const side = debit > 0 ? 'D' : 'C'
    const key = `${l.accountCode}|${l.thirdPartyId ?? ''}|${side}|${l.description ?? ''}`
    const prev = out.get(key)
    if (prev) {
      prev.debit = round2((prev.debit ?? 0) + debit)
      prev.credit = round2((prev.credit ?? 0) + credit)
      if (l.taxBase != null) prev.taxBase = round2((prev.taxBase ?? 0) + l.taxBase)
    } else out.set(key, { ...l, debit, credit })
  }
  return [...out.values()]
}

/** Periodo contable AAAA-MM en hora de Colombia. */
export function periodOf(date: Date): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit' }).formatToParts(date)
  return `${p.find((x) => x.type === 'year')!.value}-${p.find((x) => x.type === 'month')!.value}`
}

// ───────────── Retenciones ─────────────

export interface WithholdingRule {
  code: string
  kind: 'RETEFUENTE' | 'RETEIVA' | 'RETEICA' | string
  name: string
  rate: number
  rateNonDeclarant: number | null
  baseUvt: number
  concept: string
  accountCode: string
  active: boolean
}

export interface WithholdingParty {
  /** Quien paga y practica la retención */
  isWithholdingAgent: boolean
  isLargeTaxpayer: boolean
}

export interface WithholdingPayee {
  /** Quien recibe el pago */
  isDeclarant: boolean
  isSelfWithholder: boolean
  isSimpleRegime: boolean
  vatRegime: string
  personType: string
}

export interface WithholdingResult {
  code: string
  kind: string
  name: string
  base: number
  rate: number
  amount: number
  accountCode: string
}

/**
 * Retenciones que practica el pagador sobre una compra o servicio.
 * - Retención en la fuente: solo si el pagador es agente de retención, el beneficiario no es autorretenedor ni del
 *   régimen simple, y la base alcanza la cuantía mínima en UVT (tarifa distinta si el beneficiario no declara renta).
 * - ReteIVA: la practican los agentes de retención de IVA (p. ej. grandes contribuyentes) sobre el IVA facturado por
 *   responsables del IVA; base mínima igual a la de la retención en la fuente del concepto.
 * - ReteICA: tarifa por mil del municipio, si el pagador es agente de retención de ICA.
 * Las tarifas y bases vienen de TaxRule: el contador las actualiza cuando cambie la norma.
 */
export function computeWithholdings(input: {
  concept: string
  base: number
  vat: number
  uvt: number
  payer: WithholdingParty
  payee: WithholdingPayee
  rules: WithholdingRule[]
  icaAgent: boolean
}): WithholdingResult[] {
  const out: WithholdingResult[] = []
  const { base, vat, uvt, payer, payee } = input
  if (base <= 0 || !payer.isWithholdingAgent) return out
  const active = input.rules.filter((r) => r.active && (r.concept === input.concept || r.concept === 'TODOS'))
  const rf = active.find((r) => r.kind === 'RETEFUENTE')
  const rfApplies = !!rf && !payee.isSelfWithholder && !payee.isSimpleRegime && base >= rf.baseUvt * uvt
  if (rf && rfApplies) {
    const rate = !payee.isDeclarant && rf.rateNonDeclarant != null ? rf.rateNonDeclarant : rf.rate
    out.push({ code: rf.code, kind: rf.kind, name: rf.name, base: round2(base), rate, amount: round2((base * rate) / 100), accountCode: rf.accountCode })
  }
  const ri = active.find((r) => r.kind === 'RETEIVA')
  const minBase = rf ? rf.baseUvt * uvt : 0
  if (ri && payer.isLargeTaxpayer && payee.vatRegime === 'RESPONSABLE_IVA' && vat > 0 && base >= minBase) {
    out.push({ code: ri.code, kind: ri.kind, name: ri.name, base: round2(vat), rate: ri.rate, amount: round2((vat * ri.rate) / 100), accountCode: ri.accountCode })
  }
  const ica = active.find((r) => r.kind === 'RETEICA')
  if (ica && input.icaAgent && base >= ica.baseUvt * uvt) {
    out.push({ code: ica.code, kind: ica.kind, name: ica.name, base: round2(base), rate: ica.rate, amount: round2((base * ica.rate) / 100), accountCode: ica.accountCode })
  }
  return out
}

// ───────────── Factura electrónica: CUFE ─────────────

const f2 = (n: number) => round2(n).toFixed(2)

export interface CufeInput {
  number: string
  issueDate: string // AAAA-MM-DD
  issueTime: string // HH:mm:ss-05:00
  subtotal: number // valor antes de impuestos
  vat: number
  inc?: number
  ica?: number
  total: number
  issuerNit: string
  buyerDocument: string
  technicalKey: string
  /** 1 producción, 2 pruebas */
  environment: '1' | '2'
}

/** Cadena y CUFE (SHA-384) según el anexo técnico de factura electrónica de venta de la DIAN. */
export function cufe(i: CufeInput): { source: string; cufe: string } {
  const source =
    i.number + i.issueDate + i.issueTime + f2(i.subtotal) + '01' + f2(i.vat) + '04' + f2(i.inc ?? 0) + '03' + f2(i.ica ?? 0) +
    f2(i.total) + i.issuerNit + i.buyerDocument + i.technicalKey + i.environment
  return { source, cufe: createHash('sha384').update(source, 'utf8').digest('hex') }
}

/** Texto del código QR de la representación gráfica (consulta del documento en el catálogo de la DIAN). */
export function qrText(i: { number: string; issueDate: string; issueTime: string; issuerNit: string; buyerDocument: string; subtotal: number; vat: number; total: number; cufe: string; environment: '1' | '2' }): string {
  const host = i.environment === '1' ? 'https://catalogo-vpfe.dian.gov.co' : 'https://catalogo-vpfe-hab.dian.gov.co'
  return [
    `NumFac: ${i.number}`, `FecFac: ${i.issueDate}`, `HorFac: ${i.issueTime}`, `NitFac: ${i.issuerNit}`, `DocAdq: ${i.buyerDocument}`,
    `ValFac: ${f2(i.subtotal)}`, `ValIva: ${f2(i.vat)}`, `ValOtroIm: 0.00`, `ValTolFac: ${f2(i.total)}`, `CUFE: ${i.cufe}`,
    `${host}/document/searchqr?documentkey=${i.cufe}`,
  ].join('\n')
}

/** Fecha y hora de emisión en hora de Colombia, con el formato del anexo técnico. */
export function bogotaStamp(d: Date): { date: string; time: string } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(d).map((x) => [x.type, x.value]),
  )
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}:${p.second}-05:00` }
}

// ───────────── Resolución de numeración ─────────────

export interface ResolutionState {
  rangeFrom: number
  rangeTo: number
  nextNumber: number
  validFrom: Date
  validTo: Date
  active: boolean
}

/** Estado de una resolución: si se puede usar y avisos de vencimiento o de rango por agotarse. */
export function resolutionStatus(r: ResolutionState, now: Date): { usable: boolean; error?: string; warning?: string; remaining: number; daysLeft: number } {
  const remaining = Math.max(0, r.rangeTo - r.nextNumber + 1)
  const daysLeft = Math.floor((r.validTo.getTime() - now.getTime()) / 86_400_000)
  if (!r.active) return { usable: false, error: 'La resolución está inactiva.', remaining, daysLeft }
  if (now < r.validFrom) return { usable: false, error: 'La resolución aún no está vigente.', remaining, daysLeft }
  if (now > r.validTo) return { usable: false, error: 'La resolución está vencida. Solicite una nueva numeración a la DIAN.', remaining, daysLeft }
  if (remaining === 0) return { usable: false, error: 'Se agotó el rango autorizado. Solicite una nueva numeración a la DIAN.', remaining, daysLeft }
  const total = r.rangeTo - r.rangeFrom + 1
  const warning =
    remaining <= Math.max(10, Math.ceil(total * 0.1)) ? `Quedan ${remaining} número(s) del rango autorizado.` : daysLeft <= 30 ? `La resolución vence en ${daysLeft} día(s).` : undefined
  return { usable: true, warning, remaining, daysLeft }
}

// ───────────── Informes ─────────────

export interface AccountRow {
  code: string
  name: string
  nature: string
  level: number
}

export interface Movement {
  accountCode: string
  debit: number
  credit: number
}

export interface TrialRow extends AccountRow {
  opening: number
  debit: number
  credit: number
  closing: number
}

/**
 * Balance de prueba: saldo inicial, movimientos y saldo final por cuenta, acumulados hacia las cuentas padre.
 * Los saldos se expresan según la naturaleza de la cuenta (positivo = saldo normal).
 */
export function trialBalance(accounts: AccountRow[], opening: Movement[], period: Movement[]): TrialRow[] {
  const sign = (nature: string) => (nature === 'DEBITO' ? 1 : -1)
  const byCode = new Map(accounts.map((a) => [a.code, a]))
  const acc = new Map<string, { op: number; d: number; c: number }>()
  const ancestors = (code: string) => accounts.filter((a) => code.startsWith(a.code)).map((a) => a.code)
  const add = (m: Movement, kind: 'op' | 'mv') => {
    for (const code of ancestors(m.accountCode)) {
      const row = acc.get(code) ?? { op: 0, d: 0, c: 0 }
      if (kind === 'op') row.op += m.debit - m.credit
      else {
        row.d += m.debit
        row.c += m.credit
      }
      acc.set(code, row)
    }
  }
  opening.forEach((m) => add(m, 'op'))
  period.forEach((m) => add(m, 'mv'))
  const rows: TrialRow[] = []
  for (const [code, v] of acc) {
    const a = byCode.get(code)
    if (!a) continue
    const s = sign(a.nature)
    const opening = round2(v.op * s)
    rows.push({ ...a, opening, debit: round2(v.d), credit: round2(v.c), closing: round2((v.op + v.d - v.c) * s) })
  }
  return rows.filter((r) => r.opening !== 0 || r.debit !== 0 || r.credit !== 0 || r.closing !== 0).sort((a, b) => a.code.localeCompare(b.code))
}

/** Saldo débito − crédito acumulado de las cuentas que empiezan por un prefijo. */
export function netByPrefix(moves: Movement[], prefix: string): number {
  return round2(moves.filter((m) => m.accountCode.startsWith(prefix)).reduce((s, m) => s + m.debit - m.credit, 0))
}

/** Estado de resultados: ingresos (4) − costos de ventas (6) − gastos (5) − costos de producción (7). */
export function incomeStatement(moves: Movement[]) {
  const ingresos = -netByPrefix(moves, '4')
  const costos = netByPrefix(moves, '6') + netByPrefix(moves, '7')
  const gastos = netByPrefix(moves, '5') - netByPrefix(moves, '59')
  const ingresosOperacionales = -netByPrefix(moves, '41')
  const gastosOperacionales = netByPrefix(moves, '51') + netByPrefix(moves, '52')
  const utilidadBruta = round2(ingresosOperacionales - costos)
  const utilidadOperacional = round2(utilidadBruta - gastosOperacionales)
  const noOperacionales = round2(-netByPrefix(moves, '42') - netByPrefix(moves, '53'))
  const impuestoRenta = netByPrefix(moves, '54')
  const utilidadNeta = round2(ingresos - costos - gastos)
  return { ingresos: round2(ingresos), ingresosOperacionales: round2(ingresosOperacionales), costos: round2(costos), utilidadBruta, gastosOperacionales: round2(gastosOperacionales), utilidadOperacional, noOperacionales, impuestoRenta: round2(impuestoRenta), utilidadNeta }
}

/** Estado de situación financiera: activo = pasivo + patrimonio (incluido el resultado del ejercicio no cerrado). */
export function balanceSheet(moves: Movement[]) {
  const activo = netByPrefix(moves, '1')
  const pasivo = -netByPrefix(moves, '2')
  const patrimonio = -netByPrefix(moves, '3')
  const resultado = incomeStatement(moves).utilidadNeta
  const totalPatrimonio = round2(patrimonio + resultado)
  return { activo, pasivo, patrimonio, resultadoEjercicio: resultado, totalPatrimonio, cuadra: Math.abs(round2(activo - pasivo - totalPatrimonio)) < 0.01 }
}

/**
 * Comprobante de cierre anual: cancela los saldos de las clases 4, 5, 6 y 7 contra 5905 y traslada el resultado
 * a 3605 (utilidad) o 3610 (pérdida).
 */
export function closingLines(balances: { accountCode: string; balance: number }[], accounts: { pyg: string; utilidad: string; perdida: string }): EntryLineInput[] {
  const lines: EntryLineInput[] = []
  let net = 0 // débito − crédito acumulado de resultados
  for (const b of balances) {
    if (!/^[4567]/.test(b.accountCode) || b.accountCode.startsWith('59') || Math.abs(b.balance) < 0.005) continue
    // b.balance = débito − crédito; para dejarla en cero se registra el movimiento contrario
    if (b.balance > 0) lines.push({ accountCode: b.accountCode, credit: round2(b.balance), description: 'Cierre anual' })
    else lines.push({ accountCode: b.accountCode, debit: round2(-b.balance), description: 'Cierre anual' })
    net += b.balance
  }
  net = round2(net)
  if (lines.length === 0) return []
  // Contrapartida en ganancias y pérdidas
  if (net > 0) lines.push({ accountCode: accounts.pyg, debit: net, description: 'Cierre anual' })
  else if (net < 0) lines.push({ accountCode: accounts.pyg, credit: -net, description: 'Cierre anual' })
  // Traslado del resultado al patrimonio: net < 0 ⇒ utilidad
  if (net < 0) {
    lines.push({ accountCode: accounts.pyg, debit: -net, description: 'Traslado de la utilidad del ejercicio' })
    lines.push({ accountCode: accounts.utilidad, credit: -net, description: 'Utilidad del ejercicio' })
  } else if (net > 0) {
    lines.push({ accountCode: accounts.perdida, debit: net, description: 'Pérdida del ejercicio' })
    lines.push({ accountCode: accounts.pyg, credit: net, description: 'Traslado de la pérdida del ejercicio' })
  }
  return lines
}

/** Edad de una cuenta por cobrar o pagar en rangos estándar. */
export function agingBucket(dueDate: Date, now: Date): 'Por vencer' | '1-30' | '31-60' | '61-90' | 'Más de 90' {
  const days = Math.floor((now.getTime() - dueDate.getTime()) / 86_400_000)
  if (days <= 0) return 'Por vencer'
  if (days <= 30) return '1-30'
  if (days <= 60) return '31-60'
  if (days <= 90) return '61-90'
  return 'Más de 90'
}
