'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { AlertTriangle, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'

type Opt = { value: string; label: string }
type Line = { accountCode: string; thirdPartyId: string; description: string; debit: string; credit: string }
const empty: Line = { accountCode: '', thirdPartyId: '', description: '', debit: '', credit: '' }
const fieldClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm'
const num = (s: string) => (s.trim() === '' ? 0 : Number(s.replace(',', '.')))

/** Nota contable o saldos iniciales con líneas libres; muestra la diferencia débito − crédito antes de guardar. */
export function EntryForm({ accounts, thirdParties, needsThirdParty }: { accounts: Opt[]; thirdParties: Opt[]; needsThirdParty: string[] }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [type, setType] = useState('CC')
  const [date, setDate] = useState(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date()))
  const [description, setDescription] = useState('')
  const [lines, setLines] = useState<Line[]>([{ ...empty }, { ...empty }])
  const totals = useMemo(() => {
    const d = lines.reduce((s, l) => s + num(l.debit), 0)
    const c = lines.reduce((s, l) => s + num(l.credit), 0)
    return { d, c, diff: Math.round((d - c) * 100) / 100 }
  }, [lines])
  const set = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)))

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (totals.diff !== 0) return setError(`El comprobante no cuadra: diferencia ${totals.diff.toFixed(2)}.`)
    const missing = lines.findIndex((l) => needsThirdParty.includes(l.accountCode) && !l.thirdPartyId)
    if (missing >= 0) return setError(`Línea ${missing + 1}: la cuenta exige tercero.`)
    setLoading(true)
    try {
      const res = await fetch('/api/contabilidad/comprobantes', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, date, description, lines: lines.filter((l) => l.accountCode).map((l) => ({ ...l, debit: num(l.debit), credit: num(l.credit) })) }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string }
      if (!res.ok) return setError(data.error ?? 'No fue posible registrar el comprobante.')
      toast.success(data.message ?? 'Comprobante registrado.')
      setOpen(false)
      setLines([{ ...empty }, { ...empty }])
      setDescription('')
      router.refresh()
    } catch {
      setError('No fue posible conectar con el servidor.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button><Plus /> Nota contable</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Nota contable o saldos iniciales</DialogTitle>
          <DialogDescription>Partida doble: la suma de débitos debe ser igual a la de créditos. Solo las cuentas sin subcuentas reciben movimiento.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4" noValidate>
          <datalist id="cuentas-puc">{accounts.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}</datalist>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1"><Label htmlFor="e-type">Tipo</Label>
              <select id="e-type" className={fieldClass} value={type} onChange={(e) => setType(e.target.value)}>
                <option value="CC">Nota contable (CC)</option><option value="SI">Saldos iniciales (SI)</option>
              </select></div>
            <div className="space-y-1"><Label htmlFor="e-date">Fecha</Label><Input id="e-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
            <div className="space-y-1"><Label htmlFor="e-desc">Concepto</Label><Input id="e-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="p. ej. Saldos a 31 de diciembre" /></div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="text-left text-xs text-muted-foreground"><tr><th className="pb-1">Cuenta</th><th className="pb-1">Tercero</th><th className="pb-1">Detalle</th><th className="pb-1">Débito</th><th className="pb-1">Crédito</th><th /></tr></thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={i} className="align-top">
                    <td className="pr-2 pb-2"><input aria-label={`Cuenta línea ${i + 1}`} list="cuentas-puc" className={fieldClass} value={l.accountCode} onChange={(e) => set(i, { accountCode: e.target.value.replace(/\D/g, '') })} placeholder="Código" /></td>
                    <td className="pr-2 pb-2"><select aria-label={`Tercero línea ${i + 1}`} className={fieldClass} value={l.thirdPartyId} onChange={(e) => set(i, { thirdPartyId: e.target.value })}><option value="">{needsThirdParty.includes(l.accountCode) ? 'Obligatorio…' : 'Sin tercero'}</option>{thirdParties.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></td>
                    <td className="pr-2 pb-2"><input aria-label={`Detalle línea ${i + 1}`} className={fieldClass} value={l.description} onChange={(e) => set(i, { description: e.target.value })} /></td>
                    <td className="pr-2 pb-2"><input aria-label={`Débito línea ${i + 1}`} inputMode="decimal" className={fieldClass} value={l.debit} onChange={(e) => set(i, { debit: e.target.value, credit: e.target.value ? '' : l.credit })} /></td>
                    <td className="pr-2 pb-2"><input aria-label={`Crédito línea ${i + 1}`} inputMode="decimal" className={fieldClass} value={l.credit} onChange={(e) => set(i, { credit: e.target.value, debit: e.target.value ? '' : l.debit })} /></td>
                    <td className="pb-2"><Button type="button" variant="ghost" size="sm" aria-label={`Quitar línea ${i + 1}`} disabled={lines.length <= 2} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 /></Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <Button type="button" variant="outline" size="sm" onClick={() => setLines((ls) => [...ls, { ...empty }])}><Plus /> Línea</Button>
            <span>Débitos <b>{totals.d.toFixed(2)}</b> · Créditos <b>{totals.c.toFixed(2)}</b> · <span className={totals.diff === 0 ? 'text-turquoise' : 'text-destructive'}>Diferencia {totals.diff.toFixed(2)}</span></span>
          </div>
          {error && <div className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive" role="alert"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{error}</span></div>}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={loading}>Cancelar</Button>
            <Button type="submit" loading={loading} className="bg-navy text-white hover:bg-navy-800 dark:bg-electric">Registrar</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
