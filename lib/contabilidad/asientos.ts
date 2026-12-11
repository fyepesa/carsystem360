// Motor de comprobantes: partida doble, periodos cerrados, consecutivo por tipo e idempotencia por documento de origen.
import { Prisma, type PrismaClient } from '@prisma/client'
import { PUC_BASE, natureFor, parentOf } from '@/lib/contabilidad/puc'
import { TAX_RULES_BASE } from '@/lib/contabilidad/impuestos'
import { compactLines, periodOf, round2, validateEntry, type EntryLineInput } from '@/lib/contabilidad/reglas'

type Tx = Prisma.TransactionClient
type Db = PrismaClient | Tx

export class AccountingError extends Error {
  constructor(message: string, public status = 400) {
    super(message)
  }
}

export const ENTRY_TYPES: Record<string, string> = {
  FV: 'Factura de venta',
  NC: 'Nota crédito de venta',
  ND: 'Nota débito de venta',
  RC: 'Recibo de caja',
  FC: 'Factura de compra / cuenta por pagar',
  CE: 'Comprobante de egreso',
  CC: 'Nota contable',
  AI: 'Ajuste de inventario',
  SI: 'Saldos iniciales',
  CI: 'Cierre anual',
}

/** Carga el PUC base y las tarifas de impuestos si la contabilidad aún no se ha inicializado. Idempotente. */
export async function ensureSetup(db: Db): Promise<boolean> {
  const n = await db.ledgerAccount.count()
  if (n > 0) return false
  await db.ledgerAccount.createMany({
    data: PUC_BASE.map((a) => ({
      code: a.code, name: a.name, nature: natureFor(a.code), level: a.code.length, parentCode: parentOf(a.code),
      requiresThirdParty: a.thirdParty ?? false, isSystem: true, description: a.description ?? null,
    })),
    skipDuplicates: true,
  })
  await db.taxRule.createMany({
    data: TAX_RULES_BASE.map((t) => ({
      code: t.code, kind: t.kind, name: t.name, rate: t.rate, rateNonDeclarant: t.rateNonDeclarant ?? null, baseUvt: t.baseUvt,
      concept: t.concept, accountCode: t.accountCode, legalRef: t.legalRef, active: t.active ?? true,
    })),
    skipDuplicates: true,
  })
  return true
}

/** Lanza un error si el periodo de la fecha está cerrado. */
export async function assertOpenPeriod(db: Db, date: Date) {
  const period = periodOf(date)
  const p = await db.accountingPeriod.findUnique({ where: { period }, select: { status: true } })
  if (p?.status === 'CERRADO') throw new AccountingError(`El periodo ${period} está cerrado. Reábralo (Contabilidad › Cierres) o use una fecha de un periodo abierto.`, 409)
}

export interface PostInput {
  type: keyof typeof ENTRY_TYPES | string
  date: Date
  description: string
  lines: EntryLineInput[]
  sourceType?: string
  sourceId?: string
  /** Si ya existe un comprobante con esta llave, se devuelve ese y no se crea otro. */
  sourceKey?: string
  documentRef?: string
  actor?: { id?: string | null; name?: string | null } | null
}

/** Valida y registra un comprobante. Debe llamarse dentro de una transacción interactiva. */
export async function postEntry(tx: Tx, input: PostInput) {
  if (input.sourceKey) {
    const existing = await tx.journalEntry.findUnique({ where: { sourceKey: input.sourceKey }, select: { id: true, type: true, number: true } })
    if (existing) return { ...existing, created: false }
  }
  const lines = compactLines(input.lines)
  const err = validateEntry(lines)
  if (err) throw new AccountingError(err)
  await assertOpenPeriod(tx, input.date)

  const codes = [...new Set(lines.map((l) => l.accountCode))]
  const accounts = await tx.ledgerAccount.findMany({ where: { code: { in: codes } }, select: { id: true, code: true, name: true, active: true, requiresThirdParty: true } })
  const byCode = new Map(accounts.map((a) => [a.code, a]))
  const missing = codes.filter((c) => !byCode.has(c))
  if (missing.length) throw new AccountingError(`La cuenta ${missing.join(', ')} no existe en el plan de cuentas. Revise Contabilidad › Parametrización.`)
  const withChildren = await tx.ledgerAccount.findMany({ where: { parentCode: { in: codes } }, select: { parentCode: true }, distinct: ['parentCode'] })
  if (withChildren.length) throw new AccountingError(`La cuenta ${withChildren.map((c) => c.parentCode).join(', ')} tiene subcuentas: registre el movimiento en una subcuenta o auxiliar.`)
  for (const l of lines) {
    const a = byCode.get(l.accountCode)!
    if (!a.active) throw new AccountingError(`La cuenta ${a.code} ${a.name} está inactiva.`)
    if (a.requiresThirdParty && !l.thirdPartyId) throw new AccountingError(`La cuenta ${a.code} ${a.name} exige tercero.`)
  }

  await tx.$queryRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext($1))::text AS ok`, `cs360:comprobante:${input.type}`)
  const last = await tx.journalEntry.aggregate({ where: { type: input.type }, _max: { number: true } })
  const number = (last._max.number ?? 0) + 1
  const totalDebit = round2(lines.reduce((s, l) => s + (l.debit ?? 0), 0))
  const totalCredit = round2(lines.reduce((s, l) => s + (l.credit ?? 0), 0))

  const e = await tx.journalEntry.create({
    data: {
      type: input.type, number, date: input.date, period: periodOf(input.date), description: input.description.slice(0, 300),
      sourceType: input.sourceType ?? null, sourceId: input.sourceId ?? null, sourceKey: input.sourceKey ?? null, documentRef: input.documentRef ?? null,
      totalDebit, totalCredit, createdById: input.actor?.id ?? null, userName: input.actor?.name ?? null,
      lines: {
        create: lines.map((l) => ({
          accountId: byCode.get(l.accountCode)!.id, thirdPartyId: l.thirdPartyId ?? null, description: l.description?.slice(0, 200) ?? null,
          debit: l.debit ?? 0, credit: l.credit ?? 0, taxBase: l.taxBase ?? null,
        })),
      },
    },
    select: { id: true, type: true, number: true },
  })
  return { ...e, created: true }
}

/** Anula una nota contable manual (los automáticos se corrigen con notas crédito o débito). */
export async function voidEntry(tx: Tx, id: string, reason: string) {
  const e = await tx.journalEntry.findUnique({ where: { id }, select: { id: true, type: true, number: true, status: true, date: true, sourceType: true } })
  if (!e) throw new AccountingError('El comprobante no existe.', 404)
  if (e.status === 'ANULADO') throw new AccountingError('El comprobante ya está anulado.')
  if (!['CC', 'SI'].includes(e.type)) throw new AccountingError('Solo se anulan notas contables y saldos iniciales. Los comprobantes automáticos se corrigen con su documento (nota crédito, anulación de la cuenta por pagar).')
  await assertOpenPeriod(tx, e.date)
  await tx.journalEntry.update({ where: { id }, data: { status: 'ANULADO', voidedAt: new Date(), voidReason: reason.slice(0, 300) } })
  return e
}

export const toNumber = (d: Prisma.Decimal | number | string | null | undefined) => (d == null ? 0 : Number(d))
