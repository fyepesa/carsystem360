import { NextResponse } from 'next/server'
import { apiGuard } from '@/lib/authz'
import { serverError } from '@/lib/api'
import { ledgerDetail, rangeFromQuery, trialBalanceReport } from '@/lib/contabilidad/informes'

export const dynamic = 'force-dynamic'

const csvCell = (v: unknown) => {
  const s = v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '')
  // Evita inyección de fórmulas al abrir en Excel.
  const safe = /^[=+\-@]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s
  return /[";\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}
const toCsv = (rows: unknown[][]) => '﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\n')

/** Exporta el balance de prueba o el libro auxiliar en CSV (separador ;, para Excel en español). */
export async function GET(req: Request) {
  const g = await apiGuard('accounting.view')
  if (!g.ok) return g.response
  const u = new URL(req.url)
  const { from, to, desde, hasta } = rangeFromQuery(u.searchParams.get('desde') ?? undefined, u.searchParams.get('hasta') ?? undefined)
  try {
    let rows: unknown[][]
    let name: string
    if (u.searchParams.get('informe') === 'auxiliar') {
      const cuenta = (u.searchParams.get('cuenta') ?? '').replace(/\D/g, '')
      const r = await ledgerDetail(cuenta, from, to, u.searchParams.get('tercero') || undefined)
      if (!r) return NextResponse.json({ error: 'La cuenta no existe.' }, { status: 404 })
      rows = [['Fecha', 'Comprobante', 'Documento', 'Cuenta', 'Tercero', 'Detalle', 'Débito', 'Crédito', 'Saldo'], ['', '', '', r.account.code, '', 'Saldo inicial', '', '', r.opening], ...r.rows.map((x) => [x.date, x.doc, x.ref, x.account, x.thirdParty, x.description, x.debit, x.credit, x.balance])]
      name = `auxiliar-${cuenta}-${desde}-${hasta}.csv`
    } else {
      const r = await trialBalanceReport(from, to)
      rows = [['Código', 'Cuenta', 'Nivel', 'Saldo inicial', 'Débitos', 'Créditos', 'Saldo final'], ...r.rows.map((x) => [x.code, x.name, x.level, x.opening, x.debit, x.credit, x.closing])]
      name = `balance-prueba-${desde}-${hasta}.csv`
    }
    return new NextResponse(toCsv(rows), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` } })
  } catch (e) {
    return serverError('Error exportando informe', e)
  }
}
