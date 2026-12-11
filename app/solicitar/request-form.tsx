'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { AlertTriangle, CheckCircle2, Clock, Plus, Send, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { SOLICITUD_CHANNELS } from '@/lib/catalogs'
import { MAX_CANTIDAD, MAX_LINEAS, useQuoteCart } from '@/components/public/quote-cart'

type Product = { sku: string; nombre: string; precio: number; disponibles: number }
type Linea = { sku: string; producto: string; cantidad: number; precioUnitario: number; descuentoPct: number; totalLinea: number }
type Pendientes = { solicitud: string; lineas: { sku: string; producto: string; cantidad: number; disponible: number }[] } | null
type AutoResp = {
  modo: 'AUTOMATICA' | 'MIXTA'; cotizacion: string; lineas: Linea[]; pendientes: Pendientes
  subtotal: number; iva: number; total: number; vigenteHasta: string
  descuentoPct?: number; descuento?: number; oferta?: { codigo: string; nombre: string; descuentoPct: number; hasta: string } | null
  recibidaEn: string; respondidaEn: string; correo: 'enviado' | 'no_configurado' | 'error'; mensaje: string
}
type AdvisorResp = { modo: 'ASESOR'; solicitud: string; mensaje: string; pendientes: Pendientes }

const cop = (n: number) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n)
const fieldClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm'

export function RequestForm() {
  const params = useSearchParams()
  const [products, setProducts] = useState<Product[]>([])
  const [v, setV] = useState({
    nombre: '', telefono: '', correo: '', tipoCliente: '', canal: '',
    vehiculo: '', mensaje: '', campana: params.get('c') ?? '', sitio: '',
  })
  const [autorizaDatos, setAutorizaDatos] = useState(false)
  const [autorizaSeguimiento, setAutorizaSeguimiento] = useState(false)
  const [autorizaPromociones, setAutorizaPromociones] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<AutoResp | AdvisorResp | null>(null)

  const cart = useQuoteCart()
  const [nuevo, setNuevo] = useState('')
  // Enlace directo de un producto (/solicitar?sku=FR-101): se agrega a la lista una sola vez.
  const skuParam = params.get('sku')?.toUpperCase() ?? ''
  const added = useRef(false)
  useEffect(() => {
    if (!cart.ready || added.current) return
    added.current = true
    if (skuParam && !cart.lines.some((l) => l.sku === skuParam)) cart.add(skuParam)
  }, [cart, skuParam])

  useEffect(() => {
    fetch('/api/publico/catalogo').then((r) => r.json()).then((j) => setProducts(j?.productos ?? [])).catch(() => setProducts([]))
  }, [])

  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV((p) => ({ ...p, [k]: e.target.value }))
  const bySku = new Map(products.map((p) => [p.sku, p]))
  const setQty = (sku: string, q: string) => {
    const n = Math.min(MAX_CANTIDAD, Math.max(1, Math.floor(Number(q) || 1)))
    cart.save(cart.lines.map((l) => (l.sku === sku ? { ...l, cantidad: n } : l)))
  }
  const estimado = cart.lines.reduce((s, l) => s + (bySku.get(l.sku)?.precio ?? 0) * l.cantidad, 0)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (!cart.lines.length) return setError('Agregue al menos un producto a la cotización.')
    if (!autorizaDatos) return setError('Debe autorizar el tratamiento de sus datos personales (Ley 1581 de 2012).')
    setLoading(true)
    try {
      const res = await fetch('/api/publico/solicitudes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...v, items: cart.lines, autorizaDatos, autorizaSeguimiento, autorizaPromociones }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error ?? 'No se pudo enviar la solicitud.')
      setResult(json)
      cart.clear()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar la solicitud.')
    } finally {
      setLoading(false)
    }
  }

  if (result) {
    const auto = result.modo !== 'ASESOR' ? result : null
    const seconds = auto ? Math.max(0, (new Date(auto.respondidaEn).getTime() - new Date(auto.recibidaEn).getTime()) / 1000) : null
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="surface-card space-y-3 p-6">
          <div className="flex items-center gap-2">
            {auto ? <CheckCircle2 className="h-6 w-6 text-emerald-600" /> : <Clock className="h-6 w-6 text-amber-600" />}
            <h1 className="text-xl font-semibold">{auto ? `Cotización ${auto.cotizacion}` : result.modo === 'ASESOR' ? `Solicitud ${result.solicitud} recibida` : ''}</h1>
          </div>
          <p className="text-sm">{result.mensaje}</p>
          {auto && (
            <>
              <table className="w-full text-sm">
                <thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-1 font-normal">Producto</th><th className="font-normal">Cant.</th><th className="hidden font-normal sm:table-cell">Precio</th><th className="hidden font-normal sm:table-cell">Desc.</th><th className="text-right font-normal">Total</th></tr></thead>
                <tbody>
                  {auto.lineas.map((l) => (
                    <tr key={l.sku} className="border-b align-top last:border-0">
                      <td className="py-1.5 pr-2">
                        <span className="font-mono text-xs">{l.sku}</span> · {l.producto}
                        <span className="block text-xs text-muted-foreground sm:hidden">{cop(l.precioUnitario)} c/u{l.descuentoPct ? ` · −${l.descuentoPct} %` : ''}</span>
                      </td>
                      <td className="py-1.5">{l.cantidad}</td>
                      <td className="hidden py-1.5 sm:table-cell">{cop(l.precioUnitario)}</td>
                      <td className="hidden py-1.5 sm:table-cell">{l.descuentoPct ? `${l.descuentoPct} %` : '—'}</td>
                      <td className="py-1.5 text-right whitespace-nowrap">{cop(l.totalLinea)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <dl className="grid grid-cols-2 gap-y-1 text-sm">
                <dt className="text-muted-foreground">Subtotal</dt><dd>{cop(auto.subtotal)}</dd>
                {!!auto.descuento && (
                  <>
                    <dt className="text-muted-foreground">Descuento</dt>
                    <dd>−{cop(auto.descuento)}{auto.oferta ? <span className="block text-xs text-muted-foreground">Incluye {auto.oferta.nombre} hasta {auto.oferta.hasta}</span> : null}</dd>
                  </>
                )}
                <dt className="text-muted-foreground">IVA</dt><dd>{cop(auto.iva)}</dd>
                <dt className="font-semibold">Total</dt><dd className="font-semibold">{cop(auto.total)}</dd>
                <dt className="text-muted-foreground">Vigente hasta</dt><dd>{new Date(auto.vigenteHasta).toLocaleDateString('es-CO', { timeZone: 'America/Bogota' })}</dd>
                <dt className="text-muted-foreground">Tiempo de respuesta</dt><dd>{seconds !== null ? `${seconds.toFixed(1)} s` : '—'}</dd>
              </dl>
            </>
          )}
          {result.pendientes && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-800 dark:bg-amber-950/40">
              <p className="font-medium">Pendiente con un asesor (solicitud {result.pendientes.solicitud})</p>
              <ul className="mt-1 text-xs">
                {result.pendientes.lineas.map((l) => <li key={l.sku}>{l.cantidad} × {l.sku} · {l.producto} (disponible: {l.disponible})</li>)}
              </ul>
            </div>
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
        <p className="mt-1 text-sm text-muted-foreground">Los productos con existencias se cotizan juntos y el precio y la vigencia le llegan en segundos. Los que no tengan existencias los gestiona un asesor.</p>
      </div>

      <div className="surface-card space-y-3 p-5">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-semibold">Productos a cotizar *</h2>
          <Link href={`/catalogo${v.campana ? `?c=${encodeURIComponent(v.campana)}` : ''}`} className="text-xs text-primary underline-offset-2 hover:underline">Buscar en el catálogo</Link>
        </div>
        {cart.lines.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aún no hay productos. Agréguelos desde el catálogo o con la lista de abajo.</p>
        ) : (
          <ul className="divide-y">
            {cart.lines.map((l) => {
              const p = bySku.get(l.sku)
              const corto = p && p.disponibles < l.cantidad
              return (
                <li key={l.sku} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <p><span className="font-mono text-xs">{l.sku}</span> · {p?.nombre ?? 'Referencia'}</p>
                    <p className={`text-xs ${corto ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}>
                      {p ? `${cop(p.precio)} c/u sin IVA · ${p.disponibles} disponible(s)${corto ? ' · la gestiona un asesor' : ''}` : ''}
                    </p>
                  </div>
                  <Label htmlFor={`cant-${l.sku}`} className="sr-only">Cantidad de {l.sku}</Label>
                  <Input id={`cant-${l.sku}`} type="number" min={1} max={MAX_CANTIDAD} className="h-9 w-20" value={l.cantidad} onChange={(e) => setQty(l.sku, e.target.value)} />
                  <Button type="button" variant="ghost" size="icon" onClick={() => cart.remove(l.sku)} aria-label={`Quitar ${l.sku}`}><Trash2 className="h-4 w-4" /></Button>
                </li>
              )
            })}
          </ul>
        )}
        {cart.lines.length < MAX_LINEAS && (
          <div className="flex gap-2">
            <Label htmlFor="nuevo" className="sr-only">Agregar producto</Label>
            <select id="nuevo" className={fieldClass} value={nuevo} onChange={(e) => setNuevo(e.target.value)}>
              <option value="">Agregar otro producto…</option>
              {products.filter((p) => !cart.lines.some((l) => l.sku === p.sku)).map((p) => <option key={p.sku} value={p.sku}>{p.sku} · {p.nombre} · {cop(p.precio)}</option>)}
            </select>
            <Button type="button" variant="outline" disabled={!nuevo} onClick={() => { cart.add(nuevo); setNuevo('') }}><Plus className="h-4 w-4" /> Agregar</Button>
          </div>
        )}
        {cart.lines.length > 0 && <p className="text-xs text-muted-foreground">Valor estimado sin IVA ni descuentos: {cop(estimado)}. El precio final lo calcula la cotización.</p>}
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
          <span><strong>Autorizo el tratamiento de mis datos personales (obligatorio)</strong> por Carsystem Repuestos S.A.S. para responder esta solicitud, conforme a la Ley 1581 de 2012 y la <Link href="/privacidad" target="_blank" className="font-medium text-primary underline">política de tratamiento de datos</Link>. Puedo conocer, actualizar, rectificar o suprimir mis datos en cualquier momento.</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={autorizaSeguimiento} onChange={(e) => setAutorizaSeguimiento(e.target.checked)} />
          <span>Autorizo que me contacten para hacer seguimiento a esta cotización (opcional, máximo dos mensajes; puedo darme de baja cuando quiera).</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={autorizaPromociones} onChange={(e) => setAutorizaPromociones(e.target.checked)} />
          <span>Quiero recibir ofertas y promociones de Carsystem Repuestos en mi correo (opcional; cada correo trae un enlace para darme de baja).</span>
        </label>
      </div>

      {error && <p className="flex items-center gap-2 text-sm text-destructive"><AlertTriangle className="h-4 w-4" /> {error}</p>}
      <Button type="submit" disabled={loading} className="w-full sm:w-auto"><Send className="h-4 w-4" /> {loading ? 'Enviando…' : 'Enviar solicitud'}</Button>
    </form>
  )
}
