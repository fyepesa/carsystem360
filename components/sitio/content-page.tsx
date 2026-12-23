import Image from 'next/image'
import Link from 'next/link'
import { JsonLd } from '@/components/sitio/json-ld'
import { Invitacion, SiteShell } from '@/components/sitio/site-shell'
import { breadcrumbJsonLd, type Miga } from '@/lib/seo'
import { paginaPorRuta, type Pagina, type Seccion } from '@/lib/sitio'

function Bloque({ s }: { s: Seccion }) {
  return (
    <section className="space-y-4">
      <h2 className="text-2xl font-semibold tracking-tight">{s.titulo}</h2>
      {s.parrafos?.map((p) => <p key={p}>{p}</p>)}
      {s.lista && <ul className="list-disc space-y-2 pl-5">{s.lista.map((l) => <li key={l}>{l}</li>)}</ul>}
      {s.pasos && <ol className="list-decimal space-y-2 pl-5">{s.pasos.map((l) => <li key={l}>{l}</li>)}</ol>}
      {s.tabla && (
        <div className="overflow-x-auto rounded-lg border bg-card" tabIndex={0} role="region" aria-label={s.titulo}>
          <table className="w-full text-left text-sm">
            <thead className="bg-muted"><tr>{s.tabla.columnas.map((c) => <th key={c} scope="col" className="px-4 py-3 font-semibold">{c}</th>)}</tr></thead>
            <tbody>{s.tabla.filas.map((f) => <tr key={f.join('|')} className="border-t">{f.map((c, i) => <td key={i} className="px-4 py-3 align-top">{c}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </section>
  )
}

/** Página de una solución o de una guía. El texto sale completo en el HTML del servidor. */
export function ContentPage({ pagina, migas, fecha, children }: { pagina: Pagina; migas: Miga[]; fecha?: string; children?: React.ReactNode }) {
  return (
    <SiteShell>
      <JsonLd data={breadcrumbJsonLd(migas)} />
      {children}
      <article>
        <header className="border-b bg-card">
          <div className="mx-auto max-w-3xl px-4 py-10 sm:py-14">
            <nav aria-label="Ruta de navegación" className="text-sm text-muted-foreground">
              <ol className="flex flex-wrap gap-x-2">
                {migas.map((m, i) => (
                  <li key={m.path} className="flex gap-2">
                    {i < migas.length - 1 ? <><Link href={m.path} className="underline-offset-4 hover:underline">{m.name}</Link><span aria-hidden="true">/</span></> : <span aria-current="page">{m.name}</span>}
                  </li>
                ))}
              </ol>
            </nav>
            <h1 className="mt-4 text-balance text-3xl font-bold tracking-tight sm:text-4xl">{pagina.h1}</h1>
            <p className="mt-4 text-lg text-muted-foreground">{pagina.entrada}</p>
            {fecha && <p className="mt-4 text-sm text-muted-foreground">{fecha}</p>}
          </div>
        </header>
        {pagina.imagen && (
          <div className="mx-auto max-w-5xl px-4 pt-10">
            <Image src={pagina.imagen.src} alt={pagina.imagen.alt} width={pagina.imagen.ancho} height={pagina.imagen.alto} priority className="h-auto w-full rounded-xl border shadow-elevated" />
          </div>
        )}
        <div className="mx-auto max-w-3xl space-y-12 px-4 py-12 leading-relaxed">
          {pagina.secciones.map((s) => <Bloque key={s.titulo} s={s} />)}
          <section className="space-y-5">
            <h2 className="text-2xl font-semibold tracking-tight">Preguntas frecuentes</h2>
            {pagina.preguntas.map((q) => <div key={q.p}><h3 className="font-semibold">{q.p}</h3><p className="mt-1 text-muted-foreground">{q.r}</p></div>)}
          </section>
          <nav aria-label="Contenido relacionado" className="border-t pt-8">
            <p className="font-semibold">Siga leyendo</p>
            <ul className="mt-3 space-y-2">
              {pagina.relacionadas.map((r) => <li key={r}><Link href={r} className="text-electric underline-offset-4 hover:underline dark:text-electric-light">{paginaPorRuta(r)?.h1}</Link></li>)}
            </ul>
          </nav>
        </div>
      </article>
      <Invitacion />
    </SiteShell>
  )
}
