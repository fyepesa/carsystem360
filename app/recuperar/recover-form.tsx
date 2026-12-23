'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function RecoverForm() {
  const [done, setDone] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const email = String(new FormData(e.currentTarget).get('email') ?? '').trim()
    setError('')
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError('Ingrese un correo electrónico válido.')
    setLoading(true)
    try {
      const res = await fetch('/api/cuenta/recuperar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) })
      if (res.ok) setDone(true)
      else setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'No fue posible enviar la solicitud.')
    } catch {
      setError('No fue posible conectar con el servidor. Revise su conexión.')
    }
    setLoading(false)
  }

  if (done) {
    return (
      <div role="status" className="space-y-2 rounded-lg bg-electric/10 px-3.5 py-3 text-sm">
        <p className="font-medium">Si el correo tiene una cuenta activa, recibirá un enlace que vence en 60 minutos.</p>
        <p className="text-muted-foreground">Revise también el correo no deseado. Si no le llega, pida al administrador de su empresa que le genere un enlace.</p>
      </div>
    )
  }
  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div className="space-y-1.5">
        <Label htmlFor="email">Correo electrónico</Label>
        <Input id="email" name="email" type="email" autoComplete="email" placeholder="nombre@empresa.com" />
      </div>
      {error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive">{error}</p>}
      <Button type="submit" className="h-11 w-full" loading={loading}>Enviar enlace</Button>
    </form>
  )
}
