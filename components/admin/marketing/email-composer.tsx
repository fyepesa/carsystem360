'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Eye, FlaskConical, RotateCcw, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { RFM_SEGMENTS } from '@/lib/marketing-rules'
import { describeSegment, fillVars, matchesSegment, renderPromoEmail, unknownVars, type FiltroSegmento } from '@/lib/email-marketing-rules'

export interface ComposerRecipient { nombre: string; tipo: string; ciudad: string | null; rfm: string | null }

const fieldClass =
  'flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

export function EmailComposer({
  recipients, cities, canRfm, vars, ofertaVigente, plantilla, cupoHoy, maxPorEnvio, userEmail,
}: {
  /** Solo clientes autorizados (estado «apto»). */
  recipients: ComposerRecipient[]
  cities: string[]
  canRfm: boolean
  vars: Record<string, string>
  ofertaVigente: boolean
  plantilla: { asunto: string; mensaje: string }
  cupoHoy: number
  maxPorEnvio: number
  userEmail: string
}) {
  const router = useRouter()
  const [filtro, setFiltro] = useState<FiltroSegmento>({ tipo: 'TODOS', rfm: 'TODOS', ciudad: '' })
  const [asunto, setAsunto] = useState(plantilla.asunto)
  const [mensaje, setMensaje] = useState(plantilla.mensaje)
  const [busy, setBusy] = useState<'' | 'prueba' | 'enviar'>('')
  const [confirm, setConfirm] = useState(false)
  const [preview, setPreview] = useState(false)

  const lista = useMemo(() => recipients.filter((r) => matchesSegment({ type: r.tipo, city: r.ciudad, rfm: r.rfm }, filtro)), [recipients, filtro])
  const lote = Math.min(lista.length, cupoHoy, maxPorEnvio)
  const raras = unknownVars(`${asunto} ${mensaje}`)
  const ejemplo = lista[0]?.nombre ?? 'Cliente'
  const mail = useMemo(() => {
    const data = { ...vars, nombre: ejemplo, enlace: '#' }
    return renderPromoEmail({ asunto: fillVars(asunto, data), mensaje: fillVars(mensaje, data), enlace: '#', enlaceBaja: '#' })
  }, [asunto, mensaje, vars, ejemplo])

  async function post(accion: 'prueba' | 'enviar') {
    setBusy(accion)
    try {
      const res = await fetch('/api/marketing/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accion, asunto, mensaje, tipo: filtro.tipo, rfm: filtro.rfm, ciudad: filtro.ciudad || undefined, confirmados: lote }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string }
      if (!res.ok) toast.error(data.error ?? 'No fue posible enviar.')
      else {
        toast.success(data.message ?? 'Listo.')
        if (accion === 'enviar') router.refresh()
      }
    } catch {
      toast.error('No hay conexión con el servidor.')
    } finally {
      setBusy('')
      setConfirm(false)
    }
  }

  return (
    <section className="surface-card space-y-5 p-6">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-base font-semibold">Nuevo envío</h2>
          <p className="text-xs text-muted-foreground">
            Solo llega a clientes que autorizaron promociones por correo. Variables: {'{nombre}'}, {'{oferta}'}, {'{descuento}'}, {'{codigo}'}, {'{hasta}'}, {'{enlace}'}. El botón al catálogo y el enlace de baja se agregan siempre.
          </p>
        </div>
        <Button
          type="button" variant="outline" size="sm"
          onClick={() => { setAsunto(plantilla.asunto); setMensaje(plantilla.mensaje) }}
          title="Vuelve a la plantilla con la oferta configurada en Precios y oferta"
        >
          <RotateCcw /> Usar plantilla de la oferta
        </Button>
      </header>
      {!ofertaVigente && (
        <p className="rounded-md bg-orange-50 p-3 text-xs text-orange-800 dark:bg-orange-950 dark:text-orange-200">
          La oferta configurada en «Precios y oferta» no está vigente hoy. Actualícela antes de anunciarla, o escriba un mensaje sin {'{descuento}'}: el catálogo cotiza con la oferta vigente, no con la del correo.
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="em-tipo">Tipo de cliente</Label>
          <select id="em-tipo" className={fieldClass} value={filtro.tipo} onChange={(e) => setFiltro({ ...filtro, tipo: e.target.value as FiltroSegmento['tipo'] })}>
            <option value="TODOS">Todos</option>
            <option value="TALLER">Talleres</option>
            <option value="PARTICULAR">Particulares</option>
          </select>
        </div>
        {canRfm && (
          <div className="space-y-1.5">
            <Label htmlFor="em-rfm">Segmento RFM</Label>
            <select id="em-rfm" className={fieldClass} value={filtro.rfm} onChange={(e) => setFiltro({ ...filtro, rfm: e.target.value })}>
              <option value="TODOS">Todos</option>
              {[...RFM_SEGMENTS, 'Sin compras'].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="em-ciudad">Ciudad</Label>
          <select id="em-ciudad" className={fieldClass} value={filtro.ciudad} onChange={(e) => setFiltro({ ...filtro, ciudad: e.target.value })}>
            <option value="">Todas</option>
            {cities.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="em-asunto">Asunto</Label>
        <Input id="em-asunto" value={asunto} maxLength={120} onChange={(e) => setAsunto(e.target.value)} />
        <p className="text-xs text-muted-foreground">Vista: «{mail.asunto}» · {mail.asunto.length} caracteres (ideal: menos de 60).</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="em-mensaje">Mensaje</Label>
        <Textarea id="em-mensaje" rows={7} value={mensaje} maxLength={3000} onChange={(e) => setMensaje(e.target.value)} />
      </div>
      {raras.length > 0 && <p className="text-xs text-destructive">Variables desconocidas: {raras.map((v) => `{${v}}`).join(', ')}.</p>}

      <div className="flex flex-wrap items-center gap-2 border-t pt-4">
        <p className="mr-auto text-sm">
          <strong>{lista.length}</strong> cliente(s) autorizados en «{describeSegment(filtro)}».
          {lista.length > lote && <span className="text-orange-700 dark:text-orange-300"> Hoy se pueden enviar {lote} (límite diario o por envío); el resto, otro día.</span>}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={() => setPreview(true)}><Eye /> Vista previa</Button>
        <Button type="button" variant="outline" size="sm" disabled={!!busy || raras.length > 0} onClick={() => post('prueba')} title={`Se envía a ${userEmail}`}>
          <FlaskConical /> {busy === 'prueba' ? 'Enviando…' : 'Enviarme una prueba'}
        </Button>
        <Button type="button" size="sm" disabled={!!busy || lote === 0 || raras.length > 0} onClick={() => setConfirm(true)}>
          <Send /> Enviar a {lote} cliente(s)
        </Button>
      </div>

      <Dialog open={preview} onOpenChange={setPreview}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{mail.asunto}</DialogTitle>
            <DialogDescription>Así lo verá {ejemplo}. Los enlaces se activan en el envío real.</DialogDescription>
          </DialogHeader>
          <iframe title="Vista previa del correo" sandbox="" srcDoc={mail.html} className="h-[60vh] w-full rounded-md border bg-white" />
        </DialogContent>
      </Dialog>

      <Dialog open={confirm} onOpenChange={(o) => !busy && setConfirm(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>¿Enviar a {lote} cliente(s)?</DialogTitle>
            <DialogDescription>
              Segmento: {describeSegment(filtro)}. Asunto: «{mail.asunto}». Un correo enviado no se puede recuperar; si no lo ha hecho, envíese primero una prueba.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)} disabled={!!busy}>Cancelar</Button>
            <Button onClick={() => post('enviar')} disabled={!!busy}><Send /> {busy === 'enviar' ? 'Enviando…' : 'Sí, enviar'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
