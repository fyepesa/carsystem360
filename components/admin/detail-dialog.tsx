'use client'

import { useState } from 'react'
import { AlertTriangle, Eye, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'

/** Detalle listo para mostrar: el servidor decide qué campos ve cada rol. */
export interface DetailPayload {
  facts: { label: string; value: string }[]
  columns: string[]
  lines: { id: string; cells: string[] }[]
  sections: { title: string; items: { title: string; detail: string }[] }[]
}

/** Botón «Ver» que abre el detalle de un pedido o una cotización; los datos se piden al abrir. */
export function DetailDialog({ title, endpoint }: { title: string; endpoint: string }) {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<DetailPayload | null>(null)
  const [error, setError] = useState('')

  async function onOpenChange(next: boolean) {
    setOpen(next)
    if (!next) return
    setData(null)
    setError('')
    try {
      const res = await fetch(endpoint, { cache: 'no-store' })
      const body = (await res.json().catch(() => ({}))) as DetailPayload & { error?: string }
      if (!res.ok) setError(body.error ?? 'No fue posible cargar el detalle.')
      else setData(body)
    } catch {
      setError('No fue posible conectar con el servidor. Revise su conexión.')
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Eye /> Ver
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>Detalle, productos e historial.</DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
          </p>
        ) : !data ? (
          <p className="flex items-center gap-2 py-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Cargando…</p>
        ) : (
          <div className="min-w-0 space-y-5">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
              {data.facts.map((f) => (
                <div key={f.label} className={f.value.length > 60 ? 'col-span-full' : ''}>
                  <dt className="text-xs text-muted-foreground">{f.label}</dt>
                  <dd className="font-medium" suppressHydrationWarning>{f.value}</dd>
                </div>
              ))}
            </dl>
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[520px] text-sm">
                <thead className="bg-muted/60 text-left text-xs text-muted-foreground">
                  <tr>{data.columns.map((c) => <th key={c} className="px-3 py-2 font-semibold">{c}</th>)}</tr>
                </thead>
                <tbody>
                  {data.lines.map((l) => (
                    <tr key={l.id} className="border-t border-border/60">
                      {l.cells.map((c, i) => <td key={i} className={`px-3 py-2 ${i === 0 ? 'whitespace-nowrap font-mono text-xs font-semibold' : ''}`}>{c}</td>)}
                    </tr>
                  ))}
                  {data.lines.length === 0 && <tr><td colSpan={data.columns.length} className="px-3 py-4 text-muted-foreground">Sin productos registrados.</td></tr>}
                </tbody>
              </table>
            </div>
            {data.sections.map((s) => (
              <section key={s.title}>
                <h3 className="mb-2 text-sm font-semibold">{s.title}</h3>
                <ul className="space-y-1.5">
                  {s.items.map((i, n) => (
                    <li key={n} className="rounded-lg bg-muted/50 px-3 py-2 text-sm">
                      <p className="font-medium">{i.title}</p>
                      {i.detail && <p className="text-xs text-muted-foreground">{i.detail}</p>}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
