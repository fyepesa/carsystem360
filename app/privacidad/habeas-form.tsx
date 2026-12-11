'use client'

import { useState } from 'react'
import { AlertTriangle, CheckCircle2, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { DOCUMENTOS_TITULAR, RELACIONES, TIPOS_SOLICITUD } from '@/lib/privacidad-rules'

const fieldClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm'
const INICIAL = { nombre: '', tipoDocumento: 'CC', documento: '', correo: '', telefono: '', relacion: 'TITULAR', tipo: 'CONSULTA', descripcion: '', sitio: '' }

/** Formulario para que el titular ejerza sus derechos (consultas y reclamos de la Ley 1581). */
export function HabeasForm() {
  const [v, setV] = useState(INICIAL)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [ok, setOk] = useState<{ radicado: string; vence: string; mensaje: string } | null>(null)
  const set = (k: keyof typeof INICIAL) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value })

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (v.nombre.trim().length < 3) return setError('Escriba su nombre completo.')
    if (!/^[0-9A-Za-z-]{4,20}$/.test(v.documento.trim())) return setError('Escriba el número de documento sin puntos.')
    if (!v.correo.trim() && !v.telefono.trim()) return setError('Indique un correo o un teléfono para responderle.')
    if (v.descripcion.trim().length < 10) return setError('Cuéntenos qué necesita (mínimo 10 caracteres).')
    setLoading(true)
    try {
      const res = await fetch('/api/publico/habeas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v) })
      const data = (await res.json().catch(() => ({}))) as { error?: string; radicado?: string; vence?: string; mensaje?: string }
      if (!res.ok) return setError(data.error ?? 'No fue posible radicar la solicitud.')
      setOk({ radicado: data.radicado ?? '', vence: data.vence ?? '', mensaje: data.mensaje ?? '' })
      setV(INICIAL)
    } catch {
      setError('No fue posible conectar con el servidor. Intente de nuevo.')
    } finally {
      setLoading(false)
    }
  }

  if (ok) {
    return (
      <div className="surface-card space-y-2 p-5">
        <p className="flex items-center gap-2 text-base font-semibold"><CheckCircle2 className="h-5 w-5 text-turquoise" /> Solicitud radicada: {ok.radicado}</p>
        <p>{ok.mensaje}</p>
        <p className="text-muted-foreground">Fecha máxima de respuesta: <strong>{ok.vence}</strong>. Guarde el número de radicado.</p>
        <Button variant="outline" size="sm" onClick={() => setOk(null)}>Hacer otra solicitud</Button>
      </div>
    )
  }

  return (
    <form onSubmit={onSubmit} className="surface-card space-y-4 p-5" noValidate>
      <div>
        <h2 className="text-lg font-semibold">Ejercer mis derechos sobre mis datos</h2>
        <p className="text-muted-foreground">Consulte, corrija, actualice o pida suprimir sus datos, o retire una autorización. Es gratis.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="h-tipo">¿Qué necesita?</Label>
          <select id="h-tipo" className={fieldClass} value={v.tipo} onChange={set('tipo')}>
            {Object.entries(TIPOS_SOLICITUD).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="h-nombre">Nombre completo del titular</Label>
          <Input id="h-nombre" value={v.nombre} onChange={set('nombre')} maxLength={120} autoComplete="name" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="h-tdoc">Tipo de documento</Label>
          <select id="h-tdoc" className={fieldClass} value={v.tipoDocumento} onChange={set('tipoDocumento')}>
            {DOCUMENTOS_TITULAR.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="h-doc">Número de documento</Label>
          <Input id="h-doc" value={v.documento} onChange={set('documento')} maxLength={20} inputMode="numeric" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="h-correo">Correo para la respuesta</Label>
          <Input id="h-correo" type="email" value={v.correo} onChange={set('correo')} maxLength={120} autoComplete="email" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="h-tel">Teléfono</Label>
          <Input id="h-tel" type="tel" value={v.telefono} onChange={set('telefono')} maxLength={20} autoComplete="tel" />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="h-rel">Usted es</Label>
          <select id="h-rel" className={fieldClass} value={v.relacion} onChange={set('relacion')}>
            {Object.entries(RELACIONES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          {v.relacion !== 'TITULAR' && <p className="text-xs text-muted-foreground">Le pediremos el documento que acredite la calidad en que actúa.</p>}
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="h-desc">Detalle de la solicitud</Label>
          <Textarea id="h-desc" rows={4} value={v.descripcion} onChange={set('descripcion')} maxLength={1500} placeholder="Ej.: Mi teléfono cambió a 300 000 0000, o: no quiero recibir más promociones." />
        </div>
        <input type="text" name="sitio" value={v.sitio} onChange={set('sitio')} tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
      </div>
      <p className="text-xs text-muted-foreground">Usaremos estos datos solo para tramitar y responder su solicitud y para verificar su identidad.</p>
      {error && <p className="flex items-center gap-2 text-sm text-destructive"><AlertTriangle className="h-4 w-4" /> {error}</p>}
      <Button type="submit" disabled={loading}><Send className="h-4 w-4" /> {loading ? 'Enviando…' : 'Radicar solicitud'}</Button>
    </form>
  )
}
