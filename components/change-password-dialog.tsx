'use client'

import { useState } from 'react'
import { signOut } from 'next-auth/react'
import { AlertTriangle, KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

const FIELDS = [
  { name: 'actual', label: 'Contraseña actual', auto: 'current-password' },
  { name: 'nueva', label: 'Contraseña nueva', auto: 'new-password', hint: 'Mínimo 8 caracteres.' },
  { name: 'repetida', label: 'Repita la contraseña nueva', auto: 'new-password' },
]

export function ChangePasswordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const [actual, nueva, repetida] = FIELDS.map((x) => String(f.get(x.name) ?? ''))
    setError('')
    if (!actual) return setError('Escriba su contraseña actual.')
    if (nueva.length < 8) return setError('La contraseña debe tener al menos 8 caracteres.')
    if (nueva !== repetida) return setError('Las contraseñas nuevas no coinciden.')
    setLoading(true)
    try {
      const res = await fetch('/api/cuenta/clave', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ actual, nueva }) })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (res.ok) return void (await signOut({ redirectTo: '/login?motivo=clave' }))
      setError(data.error ?? 'No fue posible cambiar la contraseña.')
    } catch {
      setError('No fue posible conectar con el servidor. Revise su conexión.')
    }
    setLoading(false)
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { setError(''); onOpenChange(o) }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Cambiar mi contraseña</DialogTitle>
          <DialogDescription>Al guardar se cierran todas sus sesiones y deberá ingresar con la contraseña nueva.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          {FIELDS.map((f) => (
            <div key={f.name} className="space-y-1.5">
              <Label htmlFor={`clave-${f.name}`}>{f.label}</Label>
              <Input id={`clave-${f.name}`} name={f.name} type="password" autoComplete={f.auto} />
              {f.hint && <p className="text-xs text-muted-foreground">{f.hint}</p>}
            </div>
          ))}
          {error && (
            <p role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
            </p>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={loading}>Cancelar</Button>
            <Button type="submit" loading={loading}>Cambiar contraseña</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Botón del encabezado del portal. */
export function ChangePasswordButton() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label="Cambiar mi contraseña" title="Cambiar mi contraseña" className="grid h-10 w-10 place-items-center rounded-lg text-white hover:bg-white/10">
        <KeyRound className="h-4 w-4" />
      </button>
      <ChangePasswordDialog open={open} onOpenChange={setOpen} />
    </>
  )
}
