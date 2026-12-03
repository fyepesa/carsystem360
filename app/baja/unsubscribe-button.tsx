'use client'
import { useState } from 'react'
import { Button } from '@/components/ui/button'

export function UnsubscribeButton({ c, t, tipo, m }: { c: string; t: string; tipo: 'seguimiento' | 'promociones'; m?: string }) {
  const [state, setState] = useState<'idle' | 'sending' | 'done' | 'error'>('idle')
  const [msg, setMsg] = useState('')
  async function go() {
    setState('sending')
    try {
      const res = await fetch('/api/publico/baja', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ c, t, tipo, m }) })
      const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
      setMsg(data.message ?? data.error ?? '')
      setState(res.ok ? 'done' : 'error')
    } catch {
      setMsg('No hay conexión. Intente de nuevo.')
      setState('error')
    }
  }
  if (state === 'done') return <p className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">{msg}</p>
  return (
    <div className="space-y-2">
      <Button onClick={go} disabled={state === 'sending'}>{state === 'sending' ? 'Procesando…' : tipo === 'promociones' ? 'Dejar de recibir promociones' : 'Dejar de recibir recordatorios'}</Button>
      {state === 'error' && <p className="text-sm text-destructive">{msg}</p>}
    </div>
  )
}
