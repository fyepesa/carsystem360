import type { MetadataRoute } from 'next'
import { absoluteUrl } from '@/lib/seo'
import { rutasIndexables } from '@/lib/sitio'

export default function sitemap(): MetadataRoute.Sitemap {
  return rutasIndexables().map(({ path, actualizado }) => ({ url: absoluteUrl(path), ...(actualizado ? { lastModified: actualizado } : {}) }))
}
