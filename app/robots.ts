import type { MetadataRoute } from 'next'
import { absoluteUrl } from '@/lib/seo'

// El catálogo, el ingreso y las páginas de cada empresa (/e/…) NO se bloquean aquí: llevan «noindex», y Google
// necesita poder abrirlas para leer esa orden.
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: '*', allow: '/', disallow: ['/admin', '/portal', '/api'] }], sitemap: absoluteUrl('/sitemap.xml') }
}
