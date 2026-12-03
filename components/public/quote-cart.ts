'use client'

// Lista de productos para cotizar (carrito de cotización) compartida entre /catalogo y /solicitar.
// Vive en el navegador (localStorage) y se borra al enviar la solicitud. Los precios nunca salen de aquí:
// la API los toma del catálogo.
import { useCallback, useMemo, useSyncExternalStore } from 'react'

export const MAX_LINEAS = 10
export const MAX_CANTIDAD = 50
const KEY = 'cs360.cotizacion'
const EVENT = 'cs360-cotizacion'

export interface CartLine { sku: string; cantidad: number }

// Respaldo en memoria si el navegador no permite localStorage (modo privado o datos bloqueados).
let memoria = '[]'

function read(): CartLine[] {
  try {
    const raw = JSON.parse(snapshot())
    if (!Array.isArray(raw)) return []
    return raw
      .filter((l) => l && typeof l.sku === 'string' && /^[A-Z]{2}-\d{3}$/.test(l.sku))
      .map((l) => ({ sku: l.sku, cantidad: Math.min(MAX_CANTIDAD, Math.max(1, Math.floor(Number(l.cantidad) || 1))) }))
      .slice(0, MAX_LINEAS)
  } catch {
    return []
  }
}

function write(lines: CartLine[]) {
  memoria = JSON.stringify(lines)
  try { localStorage.setItem(KEY, memoria) } catch { /* sin almacenamiento: la lista vive solo en la página */ }
  window.dispatchEvent(new Event(EVENT))
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb)
  window.addEventListener('storage', cb)
  return () => { window.removeEventListener(EVENT, cb); window.removeEventListener('storage', cb) }
}
// La instantánea es el texto guardado (estable entre lecturas); la lista se arma a partir de él.
function snapshot(): string { try { return localStorage.getItem(KEY) ?? memoria } catch { return memoria } }
const noop = () => () => {}

export function useQuoteCart() {
  const raw = useSyncExternalStore(subscribe, snapshot, () => '[]')
  const ready = useSyncExternalStore(noop, () => true, () => false)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const lines = useMemo(() => read(), [raw])

  const save = useCallback((next: CartLine[]) => write(next), [])

  const add = useCallback((sku: string, cantidad = 1) => {
    const cur = read()
    const hit = cur.find((l) => l.sku === sku)
    if (hit) hit.cantidad = Math.min(MAX_CANTIDAD, hit.cantidad + cantidad)
    else if (cur.length < MAX_LINEAS) cur.push({ sku, cantidad })
    else return false
    save(cur)
    return true
  }, [save])

  const remove = useCallback((sku: string) => save(read().filter((l) => l.sku !== sku)), [save])
  const clear = useCallback(() => save([]), [save])

  return { lines, ready, add, remove, clear, save }
}
