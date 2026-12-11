import Link from 'next/link'
import { BrandLogo } from '@/components/brand-logo'
import { ThemeToggle } from '@/components/theme-toggle'

/** Marco de las páginas públicas (catálogo y solicitud). No consulta la base: los datos llegan por la API. */
export function PublicShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="sticky top-0 z-30 bg-navy/95 text-white shadow-elevated backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-2 px-3 sm:px-4">
          <Link href="/catalogo" aria-label="Catálogo" className="min-w-0 shrink">
            <BrandLogo />
          </Link>
          <nav className="flex shrink-0 items-center text-[13px] sm:gap-1 sm:text-sm">
            <Link href="/catalogo" className="rounded-md px-1.5 py-2 hover:bg-white/10 sm:px-3">Catálogo</Link>
            <Link href="/solicitar" className="rounded-md px-1.5 py-2 hover:bg-white/10 sm:px-3">Cotizar</Link>
            <Link href="/login" className="rounded-md px-1.5 py-2 hover:bg-white/10 sm:px-3">Ingresar</Link>
            <ThemeToggle className="text-white hover:bg-white/10 hover:text-white" />
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-8">{children}</main>
      <footer className="py-6 text-center text-xs text-muted-foreground">
        Carsystem Repuestos S.A.S. · Medellín · Sus datos se tratan conforme a la Ley 1581 de 2012 ·{' '}
        <Link href="/privacidad" className="underline hover:text-foreground">Política de tratamiento de datos</Link> ·{' '}
        <Link href="/privacidad#solicitud" className="underline hover:text-foreground">Ejercer mis derechos</Link>
      </footer>
    </div>
  )
}
