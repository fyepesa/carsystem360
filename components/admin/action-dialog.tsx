'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { AlertTriangle, CheckCircle2, ClipboardCheck, PackagePlus, Plus, Power, Search, Send, Truck } from 'lucide-react'
import { Button, type ButtonProps } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'

export type FieldOption = { value: string; label: string }
export type ActionField = {
  name: string
  label: string
  type?: 'text' | 'email' | 'tel' | 'number' | 'date' | 'textarea' | 'select' | 'password'
  required?: boolean
  placeholder?: string
  options?: FieldOption[]
  defaultValue?: string
  hint?: string
  min?: number
  full?: boolean
}

/** Línea de un documento con la cantidad por registrar. `seen` = lo ya registrado al abrir la página. */
export type QuantityLine = { id: string; label: string; detail: string; max: number; seen: number; defaultValue?: number }

const ICONS = { plus: Plus, check: CheckCircle2, power: Power, clipboard: ClipboardCheck, package: PackagePlus, search: Search, send: Send, truck: Truck }
export type ActionIcon = keyof typeof ICONS

const fieldClass =
  'flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'

export function ActionDialog({
  label,
  title,
  description,
  endpoint,
  method = 'POST',
  fields,
  quantities,
  fixed,
  sendEmpty = false,
  submitLabel = 'Guardar',
  successMessage,
  icon = 'plus',
  variant = 'default',
  size = 'default',
  className,
}: {
  label: string
  title: string
  description?: string
  endpoint: string
  method?: 'POST' | 'PATCH' | 'DELETE'
  fields: ActionField[]
  /** Cantidad por línea del documento (recepción, devolución); se envía como `lines`. */
  quantities?: QuantityLine[]
  fixed?: Record<string, string | boolean>
  /** Envía también los campos vacíos (formularios de edición: vacío = borrar el dato). */
  sendEmpty?: boolean
  submitLabel?: string
  successMessage?: string
  icon?: ActionIcon
  variant?: ButtonProps['variant']
  size?: ButtonProps['size']
  className?: string
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  // Respuesta 409 con «confirmar»: el servidor pide aceptar un riesgo (p. ej. cupo de crédito) antes de seguir.
  const [confirm, setConfirm] = useState<{ campo: string; mensaje: string } | null>(null)
  const Icon = ICONS[icon] ?? Plus

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError('')
    const form = new FormData(e.currentTarget)
    const payload: Record<string, unknown> = { ...(fixed ?? {}) }
    for (const f of fields) {
      const v = String(form.get(f.name) ?? '').trim()
      if (f.required && !v) {
        setError(`Complete el campo "${f.label}".`)
        return
      }
      if (v || sendEmpty) payload[f.name] = v
    }
    if (quantities) {
      payload.lines = quantities.map((l) => ({ id: l.id, seen: l.seen, quantity: Number(form.get(`q-${l.id}`) || 0) }))
      const over = quantities.find((l) => Number(form.get(`q-${l.id}`) || 0) > l.max)
      if (over) {
        setError(`${over.label}: máximo ${over.max}.`)
        return
      }
    }
    if (confirm) payload[confirm.campo] = true
    setLoading(true)
    try {
      const res = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string; confirmar?: { campo: string; mensaje: string } }
      if (!res.ok) {
        if (res.status === 409 && data?.confirmar && !confirm) {
          setConfirm(data.confirmar)
          return
        }
        setError(data?.error ?? 'No fue posible completar la acción.')
        return
      }
      toast.success(data?.message ?? successMessage ?? 'Acción registrada correctamente.')
      setConfirm(null)
      setOpen(false)
      router.refresh()
    } catch (err) {
      console.error('Error al enviar la acción', err)
      setError('No fue posible conectar con el servidor. Revise su conexión.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) {
          setError('')
          setConfirm(null)
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant={variant} size={size} className={className}>
          <Icon /> {label}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          {quantities && (
            <ul className="divide-y rounded-lg border">
              {quantities.map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <label htmlFor={`q-${l.id}`} className="min-w-0 text-sm">
                    <span className="block font-medium">{l.label}</span>
                    <span className="block text-xs text-muted-foreground">{l.detail}</span>
                  </label>
                  <Input id={`q-${l.id}`} name={`q-${l.id}`} type="number" inputMode="numeric" min={0} max={l.max} step={1} defaultValue={l.defaultValue ?? 0} className="w-20 shrink-0 text-right" />
                </li>
              ))}
            </ul>
          )}
          {fields.length > 0 && (
            <div className="grid gap-4 sm:grid-cols-2">
              {fields.map((f) => {
                const id = `f-${f.name}`
                const span = f.full || f.type === 'textarea' ? 'sm:col-span-2' : ''
                return (
                  <div key={f.name} className={`space-y-1.5 ${span}`}>
                    <Label htmlFor={id}>
                      {f.label}
                      {f.required && <span className="text-destructive"> *</span>}
                    </Label>
                    {f.type === 'select' ? (
                      <select id={id} name={f.name} defaultValue={f.defaultValue ?? ''} className={fieldClass}>
                        {!f.required || !f.defaultValue ? <option value="">{f.placeholder ?? 'Seleccione…'}</option> : null}
                        {(f.options ?? []).map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    ) : f.type === 'textarea' ? (
                      <Textarea id={id} name={f.name} defaultValue={f.defaultValue} placeholder={f.placeholder} rows={3} />
                    ) : (
                      <Input
                        id={id}
                        name={f.name}
                        type={f.type ?? 'text'}
                        defaultValue={f.defaultValue}
                        placeholder={f.placeholder}
                        min={f.type === 'number' ? (f.min ?? 0) : undefined}
                        step={f.type === 'number' ? 'any' : undefined}
                        autoComplete={f.type === 'password' ? 'new-password' : 'off'}
                      />
                    )}
                    {f.hint && <p className="text-xs text-muted-foreground">{f.hint}</p>}
                  </div>
                )
              })}
            </div>
          )}
          {confirm && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200" role="alert">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{confirm.mensaje}</span>
            </div>
          )}
          {error && (
            <div className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive" role="alert">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={loading}>
              Cancelar
            </Button>
            <Button type="submit" loading={loading} className="bg-navy text-white hover:bg-navy-800 dark:bg-electric dark:hover:bg-electric-dark">
              {confirm ? 'Confirmar y continuar' : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
