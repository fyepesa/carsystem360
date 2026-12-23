'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

export function ResetForm() {
  // null = aún no se ha leído la dirección (el enlace lleva la clave después de «#», que el servidor no recibe).
  const [token, setToken] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [expired, setExpired] = useState(false)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    const read = () => { setToken(window.location.hash.slice(1)); setExpired(false) }
    read()
    window.addEventListener('hashchange', read)
    return () => window.removeEventListener('hashchange', read)
  }, [])

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    const password = String(f.get('password') ?? '')
    setError('')
    if (password.length < 8) return setError('La contraseña debe tener al menos 8 caracteres.')
    if (password !== String(f.get('confirm') ?? '')) return setError('Las contraseñas no coinciden.')
    setLoading(true)
    try {
      const res = await fetch('/api/cuenta/restablecer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password }) })
      if (res.ok) return window.location.assign('/login?motivo=clave')
      if (res.status === 410) setExpired(true)
      setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'No fue posible guardar la contraseña.')
    } catch {
      setError('No fue posible conectar con el servidor. Revise su conexión.')
    }
    setLoading(false)
  }

  if (token === '' || expired) {
    return (
      <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive">
        {error || 'El enlace está incompleto.'} <Link href="/recuperar" className="font-semibold underline">Pedir un enlace</Link>
      </p>
    )
  }
  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div className="space-y-1.5">
        <Label htmlFor="password">Contraseña nueva</Label>
        <Input id="password" name="password" type="password" autoComplete="new-password" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="confirm">Repita la contraseña</Label>
        <Input id="confirm" name="confirm" type="password" autoComplete="new-password" />
      </div>
      {error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2.5 text-sm text-destructive">{error}</p>}
      <Button type="submit" className="h-11 w-full" loading={loading} disabled={token === null}>Guardar contraseña</Button>
    </form>
  )
}
