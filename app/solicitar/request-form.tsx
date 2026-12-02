'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { AlertTriangle, CheckCircle2, Clock, Send } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { SOLICITUD_CHANNELS } from '@/lib/catalogs'

type Product = { sku: string; nombre: string; precio: number; disponibles: number }
type AutoResp = {
  modo: 'AUTOMATICA'; cotizacion: string; producto: { sku: string; nombre: string }; cantidad: number
  precioUnitario: number; subtotal: number; iva: number; total: number; vigenteHasta: string
  descuentoPct?: number; descuento?: number; oferta?: { codigo: string; nombre: string; descuentoPct: number; hasta: string } | null
  recibidaEn: string; respondidaEn: string; correo: 'enviado' | 'no_configurado' | 'error'; mensaje: string
}
type AdvisorResp = { modo: 'ASESOR'; solicitud: string; mensaje: string }

const cop = (n: number) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n)
const fieldClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm'

export function RequestForm() {
  const params = useSearchParams()
  const [products, setProducts] = useState<Product[]>([])
  const [v, setV] = useState({
    nombre: '', telefono: '', correo: '', tipoCliente: '', canal: '', sku: params.get('sku') ?? '', cantidad: '1',
    vehiculo: '', mensaje: '', campana: params.get('c') ?? '', sitio: '',
  })
  const [autorizaDatos, setAutorizaDatos] = useState(false)
  const [autorizaSeguimiento, setAutorizaSeguimiento] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<AutoResp | AdvisorResp | null>(null)

  useEffect(() => {
    fetch('/api/publico/catalogo').then((r) => r.json()).then((j) => setProducts(j?.productos ?? [])).catch(() => setProducts([]))
  }, [])

  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV((p) => ({ ...p, [k]: e.target.value }))
  const selected = products.find((p) => p.sku === v.sku)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (!autorizaDatos) return setError('Debe autorizar el tratamiento de sus datos personales (Ley 1581 de 2012).')
    setLoading(true)
    try {
      const res = await fetch('/api/publico/solicitudes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...v, cantidad: Number(v.cantidad), autorizaDatos, autorizaSeguimiento }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error ?? 'No se pudo enviar la solicitud.')
      setResult(json)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar la solicitud.')
    } finally {
      setLoading(false)
    }
  }

  if (result) {
    const seconds = result.modo === 'AUTOMATICA' ? Math.max(0, (new Date(result.respondidaEn).getTime() - new Date(result.recibidaEn).getTime()) / 1000) : null
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <div className="surface-card space-y-3 p-6">
          <div className="flex items-center gap-2">
            {result.modo === 'AUTOMATICA' ? <CheckCircle2 className="h-6 w-6 text-emerald-600" /> : <Clock className="h-6 w-6 text-amber-600" />}
            <h1 className="text-xl font-semibold">{result.modo === 'AUTOMATICA' ? `Cotización ${result.cotizacion}` : `Solicitud ${result.solicitud} recibida`}</h1>
          </div>
          <p className="text-sm">{result.mensaje}</p>
          {result.modo === 'AUTOMATICA' && (
            <dl className="grid grid-cols-2 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Producto</dt><dd>{result.producto.sku} · {result.producto.nombre}</dd>
              <dt className="text-muted-foreground">Cantidad</dt><dd>{result.cantidad}</dd>
              <dt className="text-muted-foreground">Precio unitario</dt><dd>{cop(result.precioUnitario)}</dd>
              <dt className="text-muted-foreground">Subtotal</dt><dd>{cop(result.subtotal)}</dd>
              {!!result.descuentoPct && (
                <>
                  <dt className="text-muted-foreground">Descuento ({result.descuentoPct} %)</dt>
                  <dd>−{cop(result.descuento ?? 0)}{result.oferta ? <span className="block text-xs text-muted-foreground">Incluye {result.oferta.nombre} hasta {result.oferta.hasta}</span> : null}</dd>
                </>
              )}
              <dt className="text-muted-foreground">IVA</dt><dd>{cop(result.iva)}</dd>
              <dt className="font-semibold">Total</dt><dd className="font-semibold">{cop(result.total)}</dd>
              <dt className="text-muted-foreground">Vigente hasta</dt><dd>{new Date(result.vigenteHasta).toLocaleDateString('es-CO', { timeZone: 'America/Bogota' })}</dd>
              <dt className="text-muted-foreground">Tiempo de respuesta</dt><dd>{seconds !== null ? `${seconds.toFixed(1)} s` : '—'}</dd>
            </dl>
          )}
        </div>
        <Button variant="outline" asChild><Link href="/catalogo">Volver al catálogo</Link></Button>
      </div>
    )
  }

  return (
    <form onSubmit={onSubmit} className="mx-auto max-w-2xl space-y-5" noValidate>
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight">Solicitar cotización</h1>
        <p className="mt-1 text-sm text-muted-foreground">Si hay existencias, el precio y la vigencia le llegan en segundos. Si no, un asesor lo contacta.</p>
      </div>

      <div className="surface-card grid gap-4 p-5 sm:grid-cols-2">
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="nombre">Nombre o razón social *</Label>
          <Input id="nombre" autoComplete="name" value={v.nombre} onChange={set('nombre')} maxLength={120} required />
        </div>
        <div className="space-y-1">
          <Label htmlFor="telefono">Teléfono / WhatsApp *</Label>
          <Input id="telefono" type="tel" autoComplete="tel" value={v.telefono} onChange={set('telefono')} maxLength={20} required />
        </div>
        <div className="space-y-1">
          <Label htmlFor="correo">Correo electrónico *</Label>
          <Input id="correo" type="email" autoComplete="email" value={v.correo} onChange={set('correo')} maxLength={120} required />
        </div>
        <div className="space-y-1">
          <Label htmlFor="tipoCliente">Tipo de cliente *</Label>
          <select id="tipoCliente" className={fieldClass} value={v.tipoCliente} onChange={set('tipoCliente')} required>
            <option value="">Seleccione…</option>
            <option value="TALLER">Taller</option>
            <option value="PARTICULAR">Particular</option>
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="canal">¿Por qué canal nos contactó? *</Label>
          <select id="canal" className={fieldClass} value={v.canal} onChange={set('canal')} required>
            <option value="">Seleccione…</option>
            {SOLICITUD_CHANNELS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="sku">Referencia *</Label>
          <select id="sku" className={fieldClass} value={v.sku} onChange={set('sku')} required>
            <option value="">Seleccione…</option>
            {products.map((p) => <option key={p.sku} value={p.sku}>{p.sku} · {p.nombre} · {cop(p.precio)}</option>)}
          </select>
          {selected && <p className="text-xs text-muted-foreground">{selected.disponibles} disponible(s)</p>}
        </div>
        <div className="space-y-1">
          <Label htmlFor="cantidad">Cantidad *</Label>
          <Input id="cantidad" type="number" min={1} max={50} value={v.cantidad} onChange={set('cantidad')} required />
        </div>
        <div className="space-y-1">
          <Label htmlFor="vehiculo">Vehículo (marca, línea, año)</Label>
          <Input id="vehiculo" placeholder="Chevrolet Spark GT 2016" value={v.vehiculo} onChange={set('vehiculo')} maxLength={120} />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="mensaje">Comentario</Label>
          <Textarea id="mensaje" rows={3} value={v.mensaje} onChange={set('mensaje')} maxLength={500} />
        </div>
        {/* Campo trampa para bots: oculto para personas. */}
        <input type="text" name="sitio" value={v.sitio} onChange={set('sitio')} tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
        {v.campana && <p className="text-xs text-muted-foreground sm:col-span-2">Código de campaña: <span className="font-mono">{v.campana}</span></p>}
      </div>

      <div className="surface-card space-y-3 p-5 text-sm">
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={autorizaDatos} onChange={(e) => setAutorizaDatos(e.target.checked)} />
          <span><strong>Autorizo el tratamiento de mis datos personales (obligatorio)</strong> por Carsystem Repuestos S.A.S. para responder esta solicitud, conforme a la Ley 1581 de 2012. Puedo conocer, actualizar, rectificar o suprimir mis datos en cualquier momento.</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={autorizaSeguimiento} onChange={(e) => setAutorizaSeguimiento(e.target.checked)} />
          <span>Autorizo que me contacten para hacer seguimiento a esta cotización (opcional, máximo dos mensajes; puedo darme de baja cuando quiera).</span>
        </label>
      </div>

      {error && <p className="flex items-center gap-2 text-sm text-destructive"><AlertTriangle className="h-4 w-4" /> {error}</p>}
      <Button type="submit" disabled={loading} className="w-full sm:w-auto"><Send className="h-4 w-4" /> {loading ? 'Enviando…' : 'Enviar solicitud'}</Button>
    </form>
  )
}
