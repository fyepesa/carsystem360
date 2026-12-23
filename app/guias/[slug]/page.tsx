import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { ContentPage } from '@/components/sitio/content-page'
import { JsonLd } from '@/components/sitio/json-ld'
import { articleJsonLd, pageMetadata } from '@/lib/seo'
import { GUIAS } from '@/lib/sitio'

type Props = { params: Promise<{ slug: string }> }

export const dynamicParams = false
export const generateStaticParams = () => GUIAS.map(({ slug }) => ({ slug }))

const fechaLarga = (iso: string) => new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`))

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  const p = GUIAS.find((g) => g.slug === slug)
  return p ? pageMetadata({ title: p.title, description: p.description, path: `/guias/${slug}`, type: 'article', modified: p.actualizado }) : {}
}

export default async function GuiaPage({ params }: Props) {
  const { slug } = await params
  const p = GUIAS.find((g) => g.slug === slug)
  if (!p) notFound()
  const path = `/guias/${slug}`
  return (
    <ContentPage pagina={p} fecha={`Actualizada el ${fechaLarga(p.actualizado)}`} migas={[{ name: 'Inicio', path: '/' }, { name: 'Guías', path: '/guias' }, { name: p.nombre, path }]}>
      <JsonLd data={articleJsonLd({ title: p.h1, description: p.description, path, published: p.publicado, modified: p.actualizado })} />
    </ContentPage>
  )
}
