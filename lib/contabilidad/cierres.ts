// Cierres: periodos mensuales (bloquean nuevos comprobantes) y cierre anual (traslada el resultado al patrimonio).
import { prisma } from '@/lib/db'
import { getConfig, type ConfigContable } from '@/lib/contabilidad/config'
import { AccountingError, postEntry, toNumber } from '@/lib/contabilidad/asientos'
import { closingLines } from '@/lib/contabilidad/reglas'
import { syncPending } from '@/lib/contabilidad/sincronizar'

type Actor = { id: string; name: string }

export async function closePeriod(period: string, actor: Actor) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new AccountingError('Periodo inválido (AAAA-MM).')
  // Antes de cerrar se contabiliza lo pendiente para que nada quede por fuera del periodo.
  await syncPending(actor)
  const [y, m] = period.split('-').map(Number)
  await prisma.accountingPeriod.upsert({
    where: { period },
    update: { status: 'CERRADO', closedAt: new Date(), closedBy: actor.name },
    create: { period, year: y, month: m, status: 'CERRADO', closedAt: new Date(), closedBy: actor.name },
  })
}

export async function reopenPeriod(period: string) {
  const p = await prisma.accountingPeriod.findUnique({ where: { period } })
  if (!p || p.status !== 'CERRADO') throw new AccountingError('El periodo no está cerrado.')
  await prisma.accountingPeriod.update({ where: { period }, data: { status: 'ABIERTO', closedAt: null, closedBy: null } })
}

/** Comprobante de cierre del año (tipo CI, fecha 31 de diciembre). Solo uno por año. */
export async function closeYear(year: number, actor: Actor, cfg?: ConfigContable) {
  const c = (cfg ?? (await getConfig())).cuentas
  const from = new Date(`${year}-01-01T00:00:00-05:00`)
  const to = new Date(`${year + 1}-01-01T00:00:00-05:00`)
  const date = new Date(`${year}-12-31T12:00:00-05:00`)
  return prisma.$transaction(async (tx) => {
    const groups = await tx.journalLine.groupBy({
      by: ['accountId'],
      where: { entry: { status: 'CONTABILIZADO', date: { gte: from, lt: to }, type: { not: 'CI' } } },
      _sum: { debit: true, credit: true },
    })
    const accounts = await tx.ledgerAccount.findMany({ where: { id: { in: groups.map((g) => g.accountId) } }, select: { id: true, code: true } })
    const code = new Map(accounts.map((a) => [a.id, a.code]))
    const balances = groups.map((g) => ({ accountCode: code.get(g.accountId)!, balance: toNumber(g._sum.debit) - toNumber(g._sum.credit) }))
    const lines = closingLines(balances, { pyg: c.gananciasPerdidas, utilidad: c.utilidadEjercicio, perdida: c.perdidaEjercicio })
    if (lines.length === 0) throw new AccountingError(`El año ${year} no tiene movimientos de resultados para cerrar.`)
    return postEntry(tx, { type: 'CI', date, description: `Cierre del ejercicio ${year}`, lines, sourceType: 'CIERRE', sourceKey: `cierre:${year}`, actor })
  })
}
