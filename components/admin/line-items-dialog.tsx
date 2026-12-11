'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { AlertTriangle, Plus, Trash2 } from 'lucide-react'
import { Button, type ButtonProps } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import type { ActionField } from '@/components/admin/action-dialog'

export type LineProduct = { id: string; sku: string; name: string; price: number; cost?: number; stock?: number }

const fieldClass =
  'flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'

const cop = (n: number) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(Number.isFinite(n) ? n : 0)

type Line = { key: string; productId: string; quantity: string; unitPrice: string; discountPct: string }
const newLine = (): Line => ({ key: Math.random().toString(36).slice(2), productId: '', quantity: '1', unitPrice: '', discountPct: '0' })

/** Línea precargada (p. ej. la orden de compra sugerida por el punto de reorden). */
export type InitialLine = { productId: string; quantity: number; unitPrice?: number }

/** Respuesta 409 que pide confirmar un riesgo (p. ej. cupo de crédito) antes de continuar. */
export type ConfirmRequest = { campo: string; mensaje: string }

export function LineItemsDialog({
  label,
  title,
  description,
  endpoint,
  products,
  headerFields = [],
  priceKind = 'price',
  taxRate = 19,
  checkStock = false,
  allowZero = false,
  quantityLabel = 'Cant.',
  initialLines,
  initialHeader,
  submitLabel = 'Guardar',
  icon,
  variant = 'default',
  size = 'default',
  className,
}: {
  label: string
  title: string
  description?: string
  endpoint: string
  products: LineProduct[]
  headerFields?: ActionField[]
  /** none = solo producto y cantidad (traslados, conteos). */
  priceKind?: 'price' | 'cost' | 'none'
  taxRate?: number
  checkStock?: boolean
  /** Permite cantidad 0 (conteo físico de un producto que no se encontró). */
  allowZero?: boolean
  quantityLabel?: string
  initialLines?: InitialLine[]
  initialHeader?: Record<string, string>
  submitLabel?: string
  icon?: React.ReactNode
  variant?: ButtonProps['variant']
  size?: ButtonProps['size']
  className?: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])
  const startLines = (): Line[] =>
    initialLines?.length
      ? initialLines.map((l) => {
          const p = productMap.get(l.productId)
          const price = l.unitPrice ?? (p ? (priceKind === 'cost' ? (p.cost ?? p.price) : p.price) : 0)
          return { ...newLine(), productId: l.productId, quantity: String(l.quantity), unitPrice: price ? String(price) : '' }
        })
      : [newLine()]
  const [lines, setLines] = useState<Line[]>(startLines)
  const [header, setHeader] = useState<Record<string, string>>(initialHeader ?? {})
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null)

  function reset() {
    setLines(startLines())
    setHeader(initialHeader ?? {})
    setError('')
    setConfirm(null)
  }

  function setLine(key: string, patch: Partial<Line>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  }
  function onPick(key: string, productId: string) {
    const p = productMap.get(productId)
    const price = p ? (priceKind === 'cost' ? (p.cost ?? p.price) : p.price) : 0
    setLine(key, { productId, unitPrice: price ? String(price) : '' })
  }

  const totals = useMemo(() => {
    let subtotal = 0
    let discount = 0
    for (const l of lines) {
      const qty = Number(l.quantity) || 0
      const price = Number(l.unitPrice) || 0
      const dpct = Number(l.discountPct) || 0
      const gross = qty * price
      subtotal += gross
      discount += gross * (dpct / 100)
    }
    const base = subtotal - discount
    const tax = priceKind === 'price' ? base * (taxRate / 100) : 0
    return { subtotal, discount, base, tax, total: base + tax }
  }, [lines, priceKind, taxRate])

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    for (const f of headerFields) {
      if (f.required && !String(header[f.name] ?? '').trim()) {
        setError(`Complete el campo "${f.label}".`)
        return
      }
    }
    const items = lines
      .filter((l) => l.productId)
      .map((l) => (priceKind === 'none'
        ? { productId: l.productId, quantity: Number(l.quantity) || 0, unitPrice: 0, discountPct: 0 }
        : { productId: l.productId, quantity: Number(l.quantity) || 0, unitPrice: Number(l.unitPrice) || 0, discountPct: Number(l.discountPct) || 0 }))
    if (items.length === 0) {
      setError('Agregue al menos un producto.')
      return
    }
    if (items.some((i) => (allowZero ? i.quantity < 0 : i.quantity <= 0) || !Number.isInteger(i.quantity))) {
      setError(allowZero ? 'Las cantidades deben ser enteros de cero en adelante.' : 'Las cantidades deben ser enteros mayores que cero.')
      return
    }
    if (new Set(items.map((i) => i.productId)).size !== items.length && priceKind === 'none') {
      setError('Cada producto debe aparecer una sola vez.')
      return
    }
    if (checkStock) {
      for (const i of items) {
        const p = productMap.get(i.productId)
        if (p && typeof p.stock === 'number' && i.quantity > p.stock) {
          setError(`Stock insuficiente de ${p.sku}: disponible ${p.stock}.`)
          return
        }
      }
    }
    const payload: Record<string, unknown> = { items }
    for (const f of headerFields) {
      const v = String(header[f.name] ?? '').trim()
      if (v) payload[f.name] = v
    }
    if (confirm) payload[confirm.campo] = true
    setLoading(true)
    try {
      const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string; confirmar?: ConfirmRequest }
      if (!res.ok) {
        if (res.status === 409 && data?.confirmar && !confirm) {
          setConfirm(data.confirmar)
          return
        }
        setError(data?.error ?? 'No fue posible completar la acción.')
        return
      }
      toast.success(data?.message ?? 'Registrado correctamente.')
      setOpen(false)
      reset()
      router.refresh()
    } catch (err) {
      console.error('Error al enviar', err)
      setError('No fue posible conectar con el servidor.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) reset() }}>
      <DialogTrigger asChild>
        <Button variant={variant} size={size} className={className}>{icon ?? <Plus />} {label}</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          {headerFields.length > 0 && (
            <div className="grid gap-4 sm:grid-cols-2">
              {headerFields.map((f) => {
                const id = `h-${f.name}`
                const span = f.full || f.type === 'textarea' ? 'sm:col-span-2' : ''
                return (
                  <div key={f.name} className={`space-y-1.5 ${span}`}>
                    <Label htmlFor={id}>{f.label}{f.required && <span className="text-destructive"> *</span>}</Label>
                    {f.type === 'select' ? (
                      <select id={id} className={fieldClass} value={header[f.name] ?? f.defaultValue ?? ''} onChange={(e) => setHeader((h) => ({ ...h, [f.name]: e.target.value }))}>
                        <option value="">{f.placeholder ?? 'Seleccione…'}</option>
                        {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    ) : f.type === 'textarea' ? (
                      <Textarea id={id} rows={2} value={header[f.name] ?? ''} onChange={(e) => setHeader((h) => ({ ...h, [f.name]: e.target.value }))} placeholder={f.placeholder} />
                    ) : (
                      <Input id={id} type={f.type ?? 'text'} value={header[f.name] ?? f.defaultValue ?? ''} onChange={(e) => setHeader((h) => ({ ...h, [f.name]: e.target.value }))} placeholder={f.placeholder} />
                    )}
                    {f.hint && <p className="text-xs text-muted-foreground">{f.hint}</p>}
                  </div>
                )
              })}
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Productos <span className="text-destructive">*</span></Label>
              <Button type="button" variant="outline" size="sm" onClick={() => setLines((p) => [...p, newLine()])}><Plus className="h-3.5 w-3.5" /> Agregar línea</Button>
            </div>
            <div className="space-y-2">
              {lines.map((l) => {
                const p = productMap.get(l.productId)
                const lineTotal = (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0) * (1 - (Number(l.discountPct) || 0) / 100)
                return (
                  <div key={l.key} className="grid grid-cols-12 gap-2 rounded-lg border border-border/60 p-2">
                    <div className={priceKind === 'none' ? 'col-span-8 sm:col-span-9' : 'col-span-12 sm:col-span-5'}>
                      <select className={fieldClass} value={l.productId} onChange={(e) => onPick(l.key, e.target.value)}>
                        <option value="">Seleccione producto…</option>
                        {products.map((pr) => <option key={pr.id} value={pr.id}>{pr.sku} · {pr.name}{checkStock && typeof pr.stock === 'number' ? ` (stock ${pr.stock})` : ''}</option>)}
                      </select>
                    </div>
                    <div className="col-span-3 sm:col-span-2">
                      <Input type="number" min={allowZero ? 0 : 1} value={l.quantity} onChange={(e) => setLine(l.key, { quantity: e.target.value })} placeholder={quantityLabel} aria-label={quantityLabel} title={quantityLabel} />
                    </div>
                    {priceKind !== 'none' && (<>
                    <div className="col-span-5 sm:col-span-2">
                      <Input type="number" min={0} value={l.unitPrice} onChange={(e) => setLine(l.key, { unitPrice: e.target.value })} placeholder={priceKind === 'cost' ? 'Costo' : 'Precio'} aria-label="Precio unitario"
                        readOnly={priceKind === 'price'} title={priceKind === 'price' ? 'Precio de lista del catálogo: solo gerencia lo cambia' : undefined} className={priceKind === 'price' ? 'bg-muted' : undefined} />
                    </div>
                    <div className="col-span-3 sm:col-span-2">
                      <Input type="number" min={0} max={100} value={l.discountPct} onChange={(e) => setLine(l.key, { discountPct: e.target.value })} placeholder="% desc." aria-label="Descuento %" />
                    </div>
                    </>)}
                    <div className="col-span-1 flex items-center justify-end">
                      <button type="button" onClick={() => setLines((prev) => (prev.length > 1 ? prev.filter((x) => x.key !== l.key) : prev))} className="text-muted-foreground hover:text-destructive" aria-label="Eliminar línea"><Trash2 className="h-4 w-4" /></button>
                    </div>
                    {p && priceKind !== 'none' && <p className="col-span-12 text-right text-xs text-muted-foreground">Subtotal línea: {cop(lineTotal)}</p>}
                  </div>
                )
              })}
            </div>
          </div>

          {priceKind !== 'none' && <div className="rounded-lg bg-muted/50 p-3 text-sm">
            <div className="flex justify-between"><span className="text-muted-foreground">Subtotal</span><span>{cop(totals.subtotal)}</span></div>
            {totals.discount > 0 && <div className="flex justify-between"><span className="text-muted-foreground">Descuento</span><span>- {cop(totals.discount)}</span></div>}
            {priceKind === 'price' && <div className="flex justify-between"><span className="text-muted-foreground">IVA ({taxRate}%)</span><span>{cop(totals.tax)}</span></div>}
            <div className="mt-1 flex justify-between border-t border-border/60 pt-1 font-semibold"><span>Total</span><span>{cop(totals.total)}</span></div>
          </div>}

          {confirm && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200" role="alert">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{confirm.mensaje}</span>
            </div>
          )}
          {error && (
            <div className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive" role="alert">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{error}</span>
            </div>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={loading}>Cancelar</Button>
            <Button type="submit" loading={loading} className="bg-navy text-white hover:bg-navy-800 dark:bg-electric dark:hover:bg-electric-dark">{confirm ? 'Confirmar y continuar' : submitLabel}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
