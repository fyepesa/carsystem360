'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { Search, ShieldCheck, AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Compat = { marca: string; modelo: string; anios: string; porConfirmar: boolean }
type Item = {
  sku: string; nombre: string; marca: string | null; categoria: string | null; especificacion: string | null
  garantiaMeses: number | null; precio: number; iva: number; precioConIva: number; disponibles: number
  estado: 'DISPONIBLE' | 'POCAS_UNIDADES' | 'AGOTADO'; compatibilidad: Compat[]
}
type Resp = { filtros: { marcas: { marca: string; lineas: string[] }[] }; total: number; productos: Item[] }

const cop = (n: number) => new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(n)
const fieldClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm'
const ESTADO: Record<Item['estado'], { label: string; cls: string }> = {
  DISPONIBLE: { label: 'Disponible', cls: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200' },
  POCAS_UNIDADES: { label: 'Pocas unidades', cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200' },
  AGOTADO: { label: 'Agotado: lo gestiona un asesor', cls: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200' },
}

type Filters = { marca: string; linea: string; anio: string; q: string }

async function fetchCatalog(f: Filters): Promise<{ data: Resp } | { error: string }> {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(f)) if (v) sp.set(k, v)
  try {
    const res = await fetch(`/api/publico/catalogo?${sp.toString()}`)
    const json = await res.json()
    if (!res.ok) return { error: json?.error ?? 'No se pudo cargar el catálogo.' }
    return { data: json as Resp }
  } catch {
    return { error: 'No se pudo cargar el catálogo.' }
  }
}

export function CatalogView() {
  const params = useSearchParams()
  const campaign = params.get('c') ?? ''
  const [marca, setMarca] = useState('')
  const [linea, setLinea] = useState('')
  const [anio, setAnio] = useState('')
  const [q, setQ] = useState('')
  const [data, setData] = useState<Resp | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  // Las opciones de filtro se toman de la carga sin filtros para que no se reduzcan al filtrar.
  const [marcas, setMarcas] = useState<{ marca: string; lineas: string[] }[]>([])

  const apply = useCallback((f: Filters, r: Awaited<ReturnType<typeof fetchCatalog>>) => {
    if ('error' in r) { setError(r.error); setLoading(false); return }
    setError('')
    setData(r.data)
    if (!f.marca && !f.linea && !f.anio && !f.q) setMarcas(r.data.filtros.marcas)
    setLoading(false)
  }, [])

  useEffect(() => {
    const f = { marca: '', linea: '', anio: '', q: '' }
    let alive = true
    fetchCatalog(f).then((r) => { if (alive) apply(f, r) })
    return () => { alive = false }
  }, [apply])

  async function load(f: Filters) {
    setLoading(true)
    apply(f, await fetchCatalog(f))
  }

  const lineOptions = marcas.find((m) => m.marca === marca)?.lineas ?? []

  function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    load({ marca, linea, anio, q })
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight">Catálogo de repuestos</h1>
        <p className="mt-1 text-sm text-muted-foreground">Busque por marca, línea y año. Con existencias, la cotización llega a su correo en segundos.</p>
      </div>

      <form onSubmit={onSubmit} className="surface-card grid gap-3 p-4 sm:grid-cols-5">
        <div className="space-y-1">
          <Label htmlFor="marca">Marca</Label>
          <select id="marca" className={fieldClass} value={marca} onChange={(e) => { setMarca(e.target.value); setLinea('') }}>
            <option value="">Todas</option>
            {marcas.map((m) => <option key={m.marca} value={m.marca}>{m.marca}</option>)}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="linea">Línea</Label>
          <select id="linea" className={fieldClass} value={linea} onChange={(e) => setLinea(e.target.value)} disabled={!marca}>
            <option value="">Todas</option>
            {lineOptions.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="anio">Año</Label>
          <Input id="anio" inputMode="numeric" maxLength={4} placeholder="Ej. 2016" value={anio} onChange={(e) => setAnio(e.target.value.replace(/\D/g, ''))} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="q">Producto o referencia</Label>
          <Input id="q" placeholder="Pastillas, FR-101…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex items-end">
          <Button type="submit" className="w-full" disabled={loading}><Search className="h-4 w-4" /> Buscar</Button>
        </div>
      </form>

      {error && <p className="flex items-center gap-2 text-sm text-destructive"><AlertTriangle className="h-4 w-4" /> {error}</p>}
      {data && !error && <p className="text-sm text-muted-foreground">{data.total} referencia(s) encontradas. Precios en COP sin IVA; el total con IVA se muestra abajo.</p>}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {(data?.productos ?? []).map((p) => {
          const st = ESTADO[p.estado]
          const href = `/solicitar?sku=${encodeURIComponent(p.sku)}${campaign ? `&c=${encodeURIComponent(campaign)}` : ''}`
          return (
            <article key={p.sku} className="surface-card flex flex-col gap-3 p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-mono text-xs text-muted-foreground">{p.sku}{p.marca ? ` · ${p.marca}` : ''}</p>
                  <h2 className="font-semibold leading-snug">{p.nombre}</h2>
                  {p.categoria && <p className="text-xs text-muted-foreground">{p.categoria}</p>}
                </div>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${st.cls}`}>{st.label}</span>
              </div>
              <div>
                <p className="text-xl font-semibold">{cop(p.precio)}</p>
                <p className="text-xs text-muted-foreground">{cop(p.precioConIva)} con IVA ({p.iva} %) · {p.disponibles} disponible(s)</p>
              </div>
              {p.compatibilidad.length > 0 && (
                <ul className="space-y-0.5 text-xs">
                  {p.compatibilidad.slice(0, 4).map((c, i) => (
                    <li key={i}>{c.marca} {c.modelo} · {c.anios}{c.porConfirmar && <span className="text-amber-600"> (confirmar con asesor)</span>}</li>
                  ))}
                </ul>
              )}
              {p.garantiaMeses ? <p className="flex items-center gap-1 text-xs text-muted-foreground"><ShieldCheck className="h-3.5 w-3.5" /> Garantía {p.garantiaMeses} meses</p> : null}
              <Button asChild className="mt-auto"><Link href={href}>Cotizar</Link></Button>
            </article>
          )
        })}
      </div>
    </div>
  )
}
