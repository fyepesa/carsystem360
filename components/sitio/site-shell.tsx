import Link from 'next/link'
import { BrandLogo } from '@/components/brand-logo'
import { ThemeToggle } from '@/components/theme-toggle'
import { GUIAS, SOLUCIONES } from '@/lib/sitio'

const foco = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/** Marco de las páginas que presentan la plataforma (inicio, soluciones y guías). */
export function SiteShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="sticky top-0 z-30 bg-navy text-white shadow-elevated">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-2 px-4">
          <Link href="/" aria-label="CarSystem360, inicio" className={`min-w-0 shrink rounded-md ${foco}`}>
            <BrandLogo subtitle="Inventario y logística" />
          </Link>
          <nav aria-label="Principal" className="flex shrink-0 items-center text-sm sm:gap-1">
            <Link href="/#soluciones" className={`hidden rounded-md px-3 py-2 hover:bg-white/10 md:block ${foco}`}>Soluciones</Link>
            <Link href="/guias" className={`hidden rounded-md px-3 py-2 hover:bg-white/10 sm:block ${foco}`}>Guías</Link>
            <Link href="/login" className={`rounded-md px-2 py-2 hover:bg-white/10 sm:px-3 ${foco}`}>Ingresar</Link>
            <ThemeToggle className="text-white hover:bg-white/10 hover:text-white" />
          </nav>
        </div>
      </header>
      <main className="flex-1">{children}</main>
      <footer className="border-t bg-card">
        <div className="mx-auto grid max-w-[1200px] gap-8 px-4 py-10 text-sm sm:grid-cols-3">
          <nav aria-label="Soluciones">
            <p className="font-semibold">Soluciones</p>
            <ul className="mt-3 space-y-2 text-muted-foreground">
              {SOLUCIONES.map((s) => <li key={s.slug}><Link className="hover:text-foreground hover:underline" href={`/software/${s.slug}`}>{s.nombre}</Link></li>)}
            </ul>
          </nav>
          <nav aria-label="Guías">
            <p className="font-semibold">Guías</p>
            <ul className="mt-3 space-y-2 text-muted-foreground">
              {GUIAS.map((g) => <li key={g.slug}><Link className="hover:text-foreground hover:underline" href={`/guias/${g.slug}`}>{g.nombre}</Link></li>)}
            </ul>
          </nav>
          <nav aria-label="Plataforma">
            <p className="font-semibold">CarSystem360</p>
            <ul className="mt-3 space-y-2 text-muted-foreground">
              <li><Link className="hover:text-foreground hover:underline" href="/registro-empresa">Registrar mi empresa</Link></li>
              <li><Link className="hover:text-foreground hover:underline" href="/catalogo">Catálogo de ejemplo</Link></li>
              <li><Link className="hover:text-foreground hover:underline" href="/privacidad">Tratamiento de datos personales</Link></li>
            </ul>
          </nav>
        </div>
      </footer>
    </div>
  )
}

/** Invitación final, igual en todas las páginas. */
export function Invitacion() {
  return (
    <section className="brand-gradient text-white">
      <div className="mx-auto flex max-w-[1200px] flex-col items-start gap-5 px-4 py-12 md:flex-row md:items-center md:justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight">Ponga su almacén en una sola plataforma</h2>
          <p className="mt-2 max-w-xl text-white/80">Tenga a la mano el RUT y, si es empresa, el certificado de Cámara de Comercio. Revisamos la solicitud y le avisamos por correo.</p>
        </div>
        <Link href="/registro-empresa" className="shrink-0 rounded-lg bg-white px-5 py-3 font-semibold text-navy transition hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-navy">Registrar mi empresa</Link>
      </div>
    </section>
  )
}
