import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { ContentPage } from '@/components/sitio/content-page'
import { pageMetadata } from '@/lib/seo'
import { SOLUCIONES } from '@/lib/sitio'

type Props = { params: Promise<{ slug: string }> }

export const dynamicParams = false
export const generateStaticParams = () => SOLUCIONES.map(({ slug }) => ({ slug }))

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  const p = SOLUCIONES.find((s) => s.slug === slug)
  return p ? pageMetadata({ title: p.title, description: p.description, path: `/software/${slug}` }) : {}
}

export default async function SolucionPage({ params }: Props) {
  const { slug } = await params
  const p = SOLUCIONES.find((s) => s.slug === slug)
  if (!p) notFound()
  return <ContentPage pagina={p} migas={[{ name: 'Inicio', path: '/' }, { name: p.nombre, path: `/software/${slug}` }]} />
}
