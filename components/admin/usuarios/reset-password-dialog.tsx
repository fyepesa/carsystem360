'use client'

import { useState } from 'react'
import { AlertTriangle, Check, Copy, KeyRound } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

type Result = { link: string; sent: boolean; hours: number }

/** Genera un enlace de un solo uso para que la persona defina su contraseña. */
export function ResetPasswordDialog({ userId, name, email }: { userId: string; name: string; email: string }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [copied, setCopied] = useState(false)

  async function generate() {
    setLoading(true)
    setError('')
    try {
      const res = await fetch(`/api/usuarios/${userId}/clave`, { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as Result & { error?: string }
      if (res.ok) setResult(data)
      else setError(data.error ?? 'No fue posible generar el enlace.')
    } catch {
      setError('No fue posible conectar con el servidor. Revise su conexión.')
    }
    setLoading(false)
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(result!.link)
      setCopied(true)
    } catch {
      setError('El navegador no permitió copiar. Seleccione el enlace y cópielo.')
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); setResult(null); setError(''); setCopied(false) }}>
      <DialogTrigger asChild>
        <Button variant="outline" size="xs"><KeyRound /> Contraseña</Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Restablecer la contraseña de {name}</DialogTitle>
          <DialogDescription>
            {result
              ? `El enlace sirve una sola vez y vence en ${result.hours} horas. Entréguelo solo a esta persona.`
              : 'Genere un enlace para que la persona elija su contraseña. La actual sigue funcionando hasta que lo use.'}
          </DialogDescription>
        </DialogHeader>
        {result && (
          <div className="space-y-3">
            <div className="flex gap-2">
              <Input readOnly value={result.link} aria-label="Enlace para definir la contraseña" onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
              <Button type="button" variant="outline" onClick={copy}>{copied ? <Check /> : <Copy />} {copied ? 'Copiado' : 'Copiar'}</Button>
            </div>
            <p className="text-sm text-muted-foreground">
              {result.sent ? `También se envió a ${email}.` : 'No se pudo enviar por correo. Copie el enlace y entréguelo por un medio seguro.'}
            </p>
          </div>
        )}
        {error && (
          <p role="alert" className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
          </p>
        )}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>{result ? 'Cerrar' : 'Cancelar'}</Button>
          {!result && <Button type="button" loading={loading} onClick={generate}>Generar enlace</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
