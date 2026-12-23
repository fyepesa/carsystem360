// SEO: dirección canónica del sitio, metadatos de las páginas públicas y datos estructurados (schema.org).
// Qué se indexa y qué no está explicado en docs/seo.md.
import type { Metadata } from 'next'

export const MARCA = 'CarSystem360'

type Env = Record<string, string | undefined>

/**
 * Dirección pública oficial, sin barra final. Al conectar un dominio propio en Vercel,
 * VERCEL_PROJECT_PRODUCTION_URL cambia sola; SITE_URL permite fijarla a mano.
 */
export function siteUrl(env: Env = process.env): string {
  const raw =
    env.SITE_URL ||
    (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '') ||
    env.NEXTAUTH_URL ||
    'http://localhost:3000'
  return raw.trim().replace(/\/+$/, '')
}

export const absoluteUrl = (path: string) => (path === '/' ? `${siteUrl()}/` : `${siteUrl()}${path}`)

/** Páginas que no deben aparecer en Google. Se pueden rastrear (si no, Google no vería esta orden). */
export const NO_INDEX: Metadata['robots'] = { index: false, follow: true }

/** Metadatos completos de una página que sí debe posicionar. */
export function pageMetadata(p: { title: string; description: string; path: string; type?: 'website' | 'article'; modified?: string }): Metadata {
  return {
    title: { absolute: p.title },
    description: p.description,
    alternates: { canonical: p.path },
    openGraph: {
      title: p.title,
      description: p.description,
      url: p.path,
      siteName: MARCA,
      locale: 'es_CO',
      images: ['/og-image.png'],
      ...(p.type === 'article' ? { type: 'article' as const, modifiedTime: p.modified } : { type: 'website' as const }),
    },
    twitter: { card: 'summary_large_image', title: p.title, description: p.description, images: ['/og-image.png'] },
  }
}

export interface Miga {
  name: string
  path: string
}

const organizacion = () => ({ '@type': 'Organization', '@id': `${siteUrl()}/#organizacion`, name: MARCA, url: absoluteUrl('/'), logo: absoluteUrl('/icon-512.png') })

export function homeJsonLd(description: string) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      organizacion(),
      { '@type': 'WebSite', '@id': `${siteUrl()}/#sitio`, name: MARCA, url: absoluteUrl('/'), inLanguage: 'es-CO', publisher: { '@id': `${siteUrl()}/#organizacion` } },
      // Sin precio ni calificaciones: no se declaran datos que la página no muestra.
      { '@type': 'SoftwareApplication', name: MARCA, description, url: absoluteUrl('/'), applicationCategory: 'BusinessApplication', operatingSystem: 'Web', inLanguage: 'es-CO', publisher: { '@id': `${siteUrl()}/#organizacion` } },
    ],
  }
}

export function breadcrumbJsonLd(migas: Miga[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: migas.map((m, i) => ({ '@type': 'ListItem', position: i + 1, name: m.name, item: absoluteUrl(m.path) })),
  }
}

export function articleJsonLd(a: { title: string; description: string; path: string; published: string; modified: string }) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: a.title,
    description: a.description,
    mainEntityOfPage: absoluteUrl(a.path),
    image: absoluteUrl('/og-image.png'),
    datePublished: a.published,
    dateModified: a.modified,
    inLanguage: 'es-CO',
    author: organizacion(),
    publisher: organizacion(),
  }
}
