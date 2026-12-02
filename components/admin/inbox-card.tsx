'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { AlertTriangle, Bot, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Pill, type PillTone } from '@/components/admin/module-ui'

export type InboxItem = {
  id: string
  code: string
  occurredAt: string
  channel: string
  notes: string | null
  customer: string
  customerType: string
  hasEmail: boolean
  sku: string
  product: string
  available: number
  advisor: string | null
  urgencia: 'ALTA' | 'MEDIA' | 'BAJA' | null
  justificacion: string | null
  borrador: string | null
  alertas: string[]
  proveedor: string | null
  modelo: string | null
  analizadaEn: string | null
}

const TONE: Record<string, PillTone> = { ALTA: 'red', MEDIA: 'orange', BAJA: 'turquoise' }

function waited(iso: string): string {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000))
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  return h < 48 ? `${h} h ${min % 60} min` : `${Math.floor(h / 24)} días`
}

async function post(url: string, body?: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) throw new Error((data.error as string) || `Error ${res.status}`)
  return data
}

export function InboxCard({ item, canManage }: { item: InboxItem; canManage: boolean }) {
  const router = useRouter()
  const [text, setText] = useState(item.borrador ?? '')
  const [urgencia, setUrgencia] = useState(item.urgencia)
  const [info, setInfo] = useState({ justificacion: item.justificacion, alertas: item.alertas, proveedor: item.proveedor })
  const [busy, setBusy] = useState<'ia' | 'send' | null>(null)
  const [confirm, setConfirm] = useState(false)

  async function analyze() {
    setBusy('ia')
    try {
      const d = await post(`/api/bandeja/${item.id}/analizar`)
      setText(d.borrador as string)
      setUrgencia(d.urgencia as InboxItem['urgencia'])
      setInfo({ justificacion: d.justificacion as string, alertas: (d.alertas as string[]) ?? [], proveedor: d.proveedor as string })
      toast.success(d.message as string)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo analizar')
    } finally {
      setBusy(null)
    }
  }

  async function send() {
    setBusy('send')
    try {
      const d = await post(`/api/bandeja/${item.id}/responder`, { mensaje: text, urgencia: urgencia ?? undefined })
      toast.success(d.message as string)
      router.refresh()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo enviar')
    } finally {
      setBusy(null)
      setConfirm(false)
    }
  }

  return (
    <article className="surface-card space-y-4 p-5">
      <header className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm font-semibold">{item.code}</span>
        {urgencia ? <Pill tone={TONE[urgencia]}>Urgencia {urgencia.toLowerCase()}</Pill> : <Pill>Sin analizar</Pill>}
        <Pill tone="navy">{item.channel}</Pill>
        {item.advisor && <Pill tone="electric">{item.advisor}</Pill>}
        <span className="ml-auto text-xs text-muted-foreground">Esperando {waited(item.occurredAt)}</span>
      </header>

      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <p><span className="text-muted-foreground">Cliente:</span> {item.customer} ({item.customerType.toLowerCase()})</p>
        <p><span className="text-muted-foreground">Referencia:</span> {item.sku} · {item.product}</p>
        <p className="sm:col-span-2"><span className="text-muted-foreground">Solicitud:</span> {item.notes ?? '—'}</p>
        <p><span className="text-muted-foreground">Disponible hoy:</span> {item.available} und.</p>
      </div>

      {info.justificacion && (
        <p className="flex items-start gap-2 rounded-lg bg-muted/60 p-3 text-sm">
          <Bot className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {info.justificacion}
            {info.proveedor && <span className="ml-1 text-xs text-muted-foreground">({info.proveedor === 'reglas' ? 'reglas, IA no disponible' : `IA: ${info.proveedor}`})</span>}
          </span>
        </p>
      )}
      {info.alertas.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-orange/40 bg-orange/5 p-3 text-xs">
          {info.alertas.map((a) => (
            <li key={a} className="flex gap-2"><AlertTriangle className="h-3.5 w-3.5 shrink-0 text-orange-dark" />{a}</li>
          ))}
        </ul>
      )}

      {canManage ? (
        <div className="space-y-3">
          <label className="block text-sm font-medium" htmlFor={`msg-${item.id}`}>Respuesta al cliente (revise y edite antes de enviar)</label>
          <Textarea id={`msg-${item.id}`} rows={6} value={text} onChange={(e) => { setText(e.target.value); setConfirm(false) }} placeholder="Pida un borrador a la IA o escriba la respuesta." maxLength={1500} />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" onClick={analyze} loading={busy === 'ia'} disabled={busy !== null}>
              <Bot className="mr-2 h-4 w-4" />{item.borrador || info.proveedor ? 'Volver a analizar' : 'Analizar con IA'}
            </Button>
            <select
              aria-label="Urgencia"
              className="h-10 rounded-lg border border-input bg-background px-3 text-sm"
              value={urgencia ?? ''}
              onChange={(e) => setUrgencia((e.target.value || null) as InboxItem['urgencia'])}
            >
              <option value="">Urgencia…</option>
              <option value="ALTA">Alta</option>
              <option value="MEDIA">Media</option>
              <option value="BAJA">Baja</option>
            </select>
            {!confirm ? (
              <Button type="button" onClick={() => setConfirm(true)} disabled={busy !== null || text.trim().length < 20 || !item.hasEmail}>
                <Send className="mr-2 h-4 w-4" />Revisar y enviar
              </Button>
            ) : (
              <Button type="button" onClick={send} loading={busy === 'send'} disabled={busy !== null}>
                <Send className="mr-2 h-4 w-4" />Confirmo: enviar al cliente
              </Button>
            )}
            {!item.hasEmail && <span className="text-xs text-muted-foreground">El cliente no tiene correo: responda por su canal.</span>}
          </div>
        </div>
      ) : (
        item.borrador && <p className="whitespace-pre-line rounded-lg border p-3 text-sm">{item.borrador}</p>
      )}
    </article>
  )
}
