'use client'

import { useRef, useState } from 'react'
import { Bot, Loader2, RotateCcw, Send, User } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

type Msg = { role: 'user' | 'assistant'; content: string }

const SUGGESTIONS = [
  '¿Qué productos debo reponer primero y por qué?',
  'Resume las alertas pendientes y dime por dónde empezar hoy.',
  '¿Qué campaña de marketing ha dado mejor resultado?',
  'Redacta un mensaje de WhatsApp para hacer seguimiento a una cotización vencida.',
]

/** Muestra negritas (**texto**), viñetas (- ) y títulos (#) del modelo sin dejar los símbolos a la vista. */
function RichText({ text }: { text: string }) {
  const lines = text.split('\n').map((l) => l.replace(/^\s*#{1,6}\s+/, '').replace(/^(\s*)[-*]\s+/, '$1• '))
  return (
    <>
      {lines.map((line, i) => (
        <span key={i}>
          {line.split(/(\*\*[^*]+\*\*)/g).map((part, j) =>
            part.startsWith('**') && part.endsWith('**') && part.length > 4 ? <strong key={j}>{part.slice(2, -2)}</strong> : part.replace(/\*\*/g, ''),
          )}
          {i < lines.length - 1 ? '\n' : ''}
        </span>
      ))}
    </>
  )
}

export function AssistantChat() {
  const [messages, setMessages] = useState<Msg[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const endRef = useRef<HTMLDivElement>(null)

  async function send(text: string) {
    const question = text.trim()
    if (!question || busy) return
    const history: Msg[] = [...messages, { role: 'user', content: question }]
    setMessages([...history, { role: 'assistant', content: '' }])
    setInput('')
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/ia/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: history.slice(-12) }),
      })
      if (!res.ok || !res.body) {
        const j = await res.json().catch(() => null)
        throw new Error(j?.error ?? `Error ${res.status}`)
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let acc = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        acc += decoder.decode(value, { stream: true })
        setMessages([...history, { role: 'assistant', content: acc }])
        endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
      }
      if (!acc.trim()) throw new Error('El asistente no devolvió respuesta.')
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Error desconocido'
      console.error('Asistente IA:', e)
      setError(msg)
      setMessages(history)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="surface-card flex flex-col rounded-xl">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <Bot className="h-5 w-5 text-accent" />
          <div>
            <p className="text-sm font-semibold">Asistente de negocio</p>
            <p className="text-xs text-muted-foreground">Responde con los datos reales del sistema que su rol puede ver.</p>
          </div>
        </div>
        {messages.length > 0 && (
          <Button variant="ghost" size="sm" onClick={() => { setMessages([]); setError(null) }} disabled={busy}>
            <RotateCcw className="mr-1 h-4 w-4" /> Nueva conversación
          </Button>
        )}
      </div>

      <div className="max-h-[520px] min-h-[320px] space-y-4 overflow-y-auto px-4 py-4">
        {messages.length === 0 && (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">Pruebe con una de estas preguntas:</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" onClick={() => send(s)} className="rounded-lg bg-muted px-3 py-2 text-left text-sm transition hover:bg-muted/70">
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`flex gap-3 ${m.role === 'user' ? 'justify-end' : ''}`}>
            {m.role === 'assistant' && <Bot className="mt-1 h-5 w-5 shrink-0 text-accent" />}
            <div className={`max-w-[85%] whitespace-pre-wrap rounded-xl px-3 py-2 text-sm ${m.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted'}`}>
              {m.content ? (m.role === 'assistant' ? <RichText text={m.content} /> : m.content) : (busy && i === messages.length - 1 ? <span className="inline-flex items-center gap-2 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Analizando datos…</span> : '')}
            </div>
            {m.role === 'user' && <User className="mt-1 h-5 w-5 shrink-0 text-muted-foreground" />}
          </div>
        ))}
        <div ref={endRef} />
      </div>

      {error && <p className="mx-4 mb-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">No se obtuvo respuesta: {error}</p>}

      <form className="flex items-end gap-2 border-t p-3" onSubmit={(e) => { e.preventDefault(); send(input) }}>
        <Textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input) } }}
          placeholder="Escriba su pregunta (Enter para enviar, Shift+Enter para nueva línea)"
          rows={2}
          maxLength={4000}
          className="min-h-[44px] resize-none"
          disabled={busy}
        />
        <Button type="submit" disabled={busy || !input.trim()} aria-label="Enviar pregunta">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </Button>
      </form>
    </div>
  )
}
