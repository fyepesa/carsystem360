// CSV para Excel en español: separador «;», coma decimal y marca UTF-8 para las tildes.
export type CsvValue = string | number | null | undefined

export function csvCell(v: CsvValue): string {
  if (typeof v === 'number') return Number.isFinite(v) ? String(v).replace('.', ',') : ''
  const s = v ?? ''
  // Evita que Excel interprete como fórmula un texto que empiece por =, +, - o @.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return /[";\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export const toCsv = (rows: CsvValue[][]) => `\uFEFF${rows.map((r) => r.map(csvCell).join(';')).join('\r\n')}`

export const csvResponse = (rows: CsvValue[][], filename: string) =>
  new Response(toCsv(rows), {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' },
  })
