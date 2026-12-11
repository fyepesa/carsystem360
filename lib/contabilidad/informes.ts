// Informes contables: balance de prueba, estados financieros, libro auxiliar, IVA y retenciones.
import { prisma } from '@/lib/db'
import { toNumber } from '@/lib/contabilidad/asientos'
import { balanceSheet, incomeStatement, round2, trialBalance, type Movement } from '@/lib/contabilidad/reglas'

const POSTED = { status: 'CONTABILIZADO' } as const

/** Movimientos agregados por cuenta en un rango [from, to). */
export async function movementsByAccount(from: Date | null, to: Date, opts: { excludeClosing?: boolean } = {}): Promise<Movement[]> {
  const groups = await prisma.journalLine.groupBy({
    by: ['accountId'],
    where: { entry: { ...POSTED, date: { ...(from ? { gte: from } : {}), lt: to }, ...(opts.excludeClosing ? { type: { not: 'CI' } } : {}) } },
    _sum: { debit: true, credit: true },
  })
  if (groups.length === 0) return []
  const accounts = await prisma.ledgerAccount.findMany({ where: { id: { in: groups.map((g) => g.accountId) } }, select: { id: true, code: true } })
  const code = new Map(accounts.map((a) => [a.id, a.code]))
  return groups.map((g) => ({ accountCode: code.get(g.accountId)!, debit: toNumber(g._sum.debit), credit: toNumber(g._sum.credit) }))
}

export async function trialBalanceReport(from: Date, to: Date) {
  const [accounts, opening, period] = await Promise.all([
    prisma.ledgerAccount.findMany({ select: { code: true, name: true, nature: true, level: true }, orderBy: { code: 'asc' } }),
    movementsByAccount(null, from),
    movementsByAccount(from, to),
  ])
  const rows = trialBalance(accounts, opening, period)
  const leaves = rows.filter((r) => !rows.some((o) => o.code !== r.code && o.code.startsWith(r.code)))
  const totals = { debit: round2(leaves.reduce((s, r) => s + r.debit, 0)), credit: round2(leaves.reduce((s, r) => s + r.credit, 0)) }
  return { rows, totals }
}

/** Estado de resultados del rango y estado de situación financiera al cierre del rango. */
export async function financialStatements(from: Date, to: Date) {
  const [periodMoves, cumulative] = await Promise.all([movementsByAccount(from, to, { excludeClosing: true }), movementsByAccount(null, to)])
  const accounts = await prisma.ledgerAccount.findMany({ select: { code: true, name: true, nature: true, level: true } })
  const byGroup = (moves: Movement[], prefixes: string[]) =>
    accounts
      .filter((a) => a.level === 4 && prefixes.some((p) => a.code.startsWith(p)))
      .map((a) => {
        const net = moves.filter((m) => m.accountCode.startsWith(a.code)).reduce((s, m) => s + m.debit - m.credit, 0)
        return { code: a.code, name: a.name, value: round2(a.nature === 'DEBITO' ? net : -net) }
      })
      .filter((r) => r.value !== 0)
  return {
    resultados: incomeStatement(periodMoves),
    detalleResultados: byGroup(periodMoves, ['4', '5', '6', '7']),
    situacion: balanceSheet(cumulative),
    detalleSituacion: byGroup(cumulative, ['1', '2', '3']),
  }
}

/** Libro auxiliar de una cuenta (y sus subcuentas), opcionalmente por tercero, con saldo acumulado. */
export async function ledgerDetail(accountCode: string, from: Date, to: Date, thirdPartyId?: string) {
  const account = await prisma.ledgerAccount.findUnique({ where: { code: accountCode }, select: { code: true, name: true, nature: true } })
  if (!account) return null
  const accWhere = { account: { code: { startsWith: accountCode } }, ...(thirdPartyId ? { thirdPartyId } : {}) }
  const [open, lines] = await Promise.all([
    prisma.journalLine.aggregate({ where: { ...accWhere, entry: { ...POSTED, date: { lt: from } } }, _sum: { debit: true, credit: true } }),
    prisma.journalLine.findMany({
      where: { ...accWhere, entry: { ...POSTED, date: { gte: from, lt: to } } },
      include: { entry: { select: { type: true, number: true, date: true, description: true, documentRef: true } }, account: { select: { code: true } }, thirdParty: { select: { name: true, documentNumber: true } } },
      orderBy: [{ entry: { date: 'asc' } }, { entry: { number: 'asc' } }],
      take: 2000,
    }),
  ])
  const sign = account.nature === 'DEBITO' ? 1 : -1
  let balance = round2((toNumber(open._sum.debit) - toNumber(open._sum.credit)) * sign)
  const opening = balance
  const rows = lines.map((l) => {
    balance = round2(balance + (toNumber(l.debit) - toNumber(l.credit)) * sign)
    return {
      id: l.id, date: l.entry.date, doc: `${l.entry.type}-${l.entry.number}`, ref: l.entry.documentRef, description: l.description ?? l.entry.description, account: l.account.code,
      thirdParty: l.thirdParty ? `${l.thirdParty.documentNumber} ${l.thirdParty.name}` : '', debit: toNumber(l.debit), credit: toNumber(l.credit), balance,
    }
  })
  return { account, opening, rows, closing: balance, truncated: lines.length === 2000 }
}

/** Resumen de IVA (generado en ventas y notas, descontable en compras) para la declaración (formulario 300). */
export async function vatSummary(from: Date, to: Date, ivaGenerado: string, ivaDescontable: string) {
  const lines = await prisma.journalLine.findMany({
    where: { account: { code: { in: [...new Set([ivaGenerado, ivaDescontable])] } }, entry: { ...POSTED, date: { gte: from, lt: to } } },
    select: { debit: true, credit: true, taxBase: true, entry: { select: { type: true } } },
  })
  const sum = (types: string[], f: (l: (typeof lines)[number]) => number) => round2(lines.filter((l) => types.includes(l.entry.type)).reduce((s, l) => s + f(l), 0))
  const generado = sum(['FV', 'ND'], (l) => toNumber(l.credit) - toNumber(l.debit))
  const devoluciones = sum(['NC'], (l) => toNumber(l.debit) - toNumber(l.credit))
  const descontable = sum(['FC'], (l) => toNumber(l.debit) - toNumber(l.credit))
  const baseVentas = sum(['FV', 'ND'], (l) => toNumber(l.taxBase))
  const baseCompras = sum(['FC'], (l) => toNumber(l.taxBase))
  return { baseVentas, generado, devoluciones, baseCompras, descontable, saldo: round2(generado - devoluciones - descontable) }
}

/** Retenciones practicadas (por pagar a la DIAN y al municipio) y sufridas, por cuenta. Base del formulario 350. */
export async function withholdingSummary(from: Date, to: Date) {
  const lines = await prisma.journalLine.findMany({
    where: { entry: { ...POSTED, date: { gte: from, lt: to } }, OR: [{ account: { code: { startsWith: '2365' } } }, { account: { code: { startsWith: '2367' } } }, { account: { code: { startsWith: '2368' } } }, { account: { code: { startsWith: '1355' } } }] },
    select: { debit: true, credit: true, taxBase: true, account: { select: { code: true, name: true } } },
  })
  const map = new Map<string, { code: string; name: string; base: number; value: number }>()
  for (const l of lines) {
    const k = l.account.code
    const row = map.get(k) ?? { code: k, name: l.account.name, base: 0, value: 0 }
    const practicada = !k.startsWith('1355')
    row.value = round2(row.value + (practicada ? toNumber(l.credit) - toNumber(l.debit) : toNumber(l.debit) - toNumber(l.credit)))
    row.base = round2(row.base + toNumber(l.taxBase))
    map.set(k, row)
  }
  const rows = [...map.values()].sort((a, b) => a.code.localeCompare(b.code))
  return { practicadas: rows.filter((r) => !r.code.startsWith('1355')), sufridas: rows.filter((r) => r.code.startsWith('1355')) }
}

export function rangeFromQuery(desde?: string, hasta?: string) {
  const ok = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined)
  const now = new Date()
  const bogota = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(now)
  const fromStr = ok(desde) ?? `${bogota.slice(0, 7)}-01`
  const toStr = ok(hasta) ?? bogota
  const from = new Date(`${fromStr}T00:00:00-05:00`)
  const to = new Date(new Date(`${toStr}T00:00:00-05:00`).getTime() + 86_400_000)
  return { from, to, desde: fromStr, hasta: toStr }
}
