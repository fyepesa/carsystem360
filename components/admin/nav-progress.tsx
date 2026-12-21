'use client'

// Barra de progreso de navegación: al hacer clic en un enlace interno aparece en la parte superior y desaparece
// cuando la nueva página ya está en pantalla. Evita la sensación de «no pasó nada» mientras el servidor prepara
// el módulo, sin agregar esperas: si la página llega en menos de 120 ms, la barra ni se muestra.
import { Suspense, useEffect, useRef, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'

function internalTarget(e: MouseEvent): string | null {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null
  const a = (e.target as Element | null)?.closest?.('a')
  if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return null
  const href = a.getAttribute('href')
  if (!href || href.startsWith('#')) return null
  const url = new URL(a.href, window.location.href)
  if (url.origin !== window.location.origin) return null
  const next = url.pathname + url.search
  return next === window.location.pathname + window.location.search ? null : next
}

function Bar() {
  const pathname = usePathname() ?? ''
  const search = useSearchParams()?.toString() ?? ''
  const current = search ? `${pathname}?${search}` : pathname
  // Ruta desde la que se inició la navegación: la barra se ve solo mientras sigamos en ella.
  const [from, setFrom] = useState<string | null>(null)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!internalTarget(e)) return
      const origin = window.location.pathname + window.location.search
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => {
        setFrom(origin)
        // Si la navegación no ocurre (un manejador la canceló), la barra no queda colgada.
        timer.current = window.setTimeout(() => setFrom(null), 15_000)
      }, 120)
    }
    // Fase de captura: next/link cancela el evento (preventDefault) antes de que llegue al documento.
    document.addEventListener('click', onClick, true)
    return () => {
      document.removeEventListener('click', onClick, true)
      window.clearTimeout(timer.current)
    }
  }, [])

  // Al cambiar de ruta se cancela el temporizador pendiente (navegaciones de menos de 120 ms).
  useEffect(() => () => window.clearTimeout(timer.current), [current])

  if (from === null || from !== current) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-0.5" role="progressbar" aria-label="Cargando página">
      <div className="cs360-nav-progress h-full bg-orange" />
    </div>
  )
}

export function NavProgress() {
  return (
    <Suspense fallback={null}>
      <Bar />
    </Suspense>
  )
}
