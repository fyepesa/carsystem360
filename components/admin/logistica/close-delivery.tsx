'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { CheckCircle2, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'

const FORM = {
  ENTREGADA: { field: 'receivedBy', label: 'Quién recibe', hint: 'Nombre de quien recibe', max: 80, button: 'Confirmar entrega' },
  FALLIDA: { field: 'incident', label: 'Motivo de la entrega fallida', hint: 'Motivo: no había quien recibiera, dirección errada…', max: 300, button: 'Confirmar' },
} as const

/** Cierra una entrega: entregada, con el nombre de quien recibe, o fallida, con el motivo. `large` = botones para celular. */
export function CloseDelivery({ id, large = false }: { id: string; large?: boolean }) {
  const router = useRouter()
  const [mode, setMode] = useState<keyof typeof FORM | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const size = large ? 'lg' : 'sm'

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!mode) return
    setBusy(true)
    try {
      const res = await fetch(`/api/logistica/entregas/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: mode, [FORM[mode].field]: text.trim() }) })
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string }
      if (!res.ok) {
        toast.error(data.error ?? 'No fue posible actualizar la entrega.')
        return
      }
      toast.success(data.message ?? 'Entrega actualizada.')
      setMode(null)
      router.refresh()
    } catch {
      toast.error('Sin conexión. La entrega no se guardó; intente de nuevo.')
    } finally {
      setBusy(false)
    }
  }
  const toggle = (m: keyof typeof FORM) => {
    setMode(mode === m ? null : m)
    setText('')
  }

  return (
    <>
      <Button type="button" size={size} variant={large ? 'default' : 'outline'} className={large ? 'flex-1' : ''} disabled={busy} aria-expanded={mode === 'ENTREGADA'} onClick={() => toggle('ENTREGADA')}><CheckCircle2 /> Entregada</Button>
      <Button type="button" size={size} variant="outline" className={large ? 'flex-1' : ''} disabled={busy} aria-expanded={mode === 'FALLIDA'} onClick={() => toggle('FALLIDA')}><XCircle /> Fallida</Button>
      {mode && (
        <form onSubmit={submit} className="flex w-full flex-wrap gap-2">
          <input autoFocus value={text} onChange={(e) => setText(e.target.value)} maxLength={FORM[mode].max} placeholder={FORM[mode].hint} aria-label={FORM[mode].label} className={`min-w-0 rounded-md border border-input bg-background px-2 ${large ? 'h-11 w-full text-base' : 'h-8 flex-1 text-xs'}`} />
          <Button type="submit" size={size} className={large ? 'w-full' : ''} variant={mode === 'FALLIDA' ? 'destructive' : 'default'} disabled={busy || text.trim().length < 3}>{FORM[mode].button}</Button>
        </form>
      )}
    </>
  )
}
