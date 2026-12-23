import Link from 'next/link'
import { JsonLd } from '@/components/sitio/json-ld'
import { Invitacion, SiteShell } from '@/components/sitio/site-shell'
import { breadcrumbJsonLd, pageMetadata } from '@/lib/seo'
import { GUIAS, GUIAS_INDICE } from '@/lib/sitio'

export const metadata = pageMetadata({ ...GUIAS_INDICE, path: '/guias' })

export default function GuiasPage() {
  return (
    <SiteShell>
      <JsonLd data={breadcrumbJsonLd([{ name: 'Inicio', path: '/' }, { name: 'Guías', path: '/guias' }])} />
      <div className="mx-auto max-w-3xl px-4 py-12 sm:py-16">
        <h1 className="text-balance text-3xl font-bold tracking-tight sm:text-4xl">Guías para administrar un almacén o una bodega</h1>
        <p className="mt-4 text-lg text-muted-foreground">Fórmulas, ejemplos en pesos y pasos que puede aplicar hoy, use o no CarSystem360.</p>
        <ul className="mt-10 divide-y border-y">
          {GUIAS.map((g) => (
            <li key={g.slug} className="py-6">
              <h2 className="text-xl font-semibold tracking-tight"><Link href={`/guias/${g.slug}`} className="underline-offset-4 hover:underline">{g.h1}</Link></h2>
              <p className="mt-2 text-muted-foreground">{g.description}</p>
            </li>
          ))}
        </ul>
      </div>
      <Invitacion />
    </SiteShell>
  )
}
