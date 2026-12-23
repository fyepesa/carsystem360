// SEO: dirección canónica, mapa del sitio, robots, límites de los textos y ejemplos numéricos de las guías.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import robots from '@/app/robots'
import sitemap from '@/app/sitemap'
import { pageMetadata, siteUrl } from '@/lib/seo'
import { GUIAS, GUIAS_INDICE, HOME, paginaPorRuta, rutasIndexables, SOLUCIONES } from '@/lib/sitio'
import { proxy } from '@/proxy'

afterEach(() => vi.unstubAllEnvs())
const TODAS = [...SOLUCIONES, ...GUIAS]

describe('dirección oficial', () => {
  it('prefiere SITE_URL, luego el dominio de producción de Vercel y luego NEXTAUTH_URL', () => {
    const env = { SITE_URL: 'https://propio.co/', VERCEL_PROJECT_PRODUCTION_URL: 'x.vercel.app', NEXTAUTH_URL: 'https://y.co' }
    expect(siteUrl(env)).toBe('https://propio.co')
    expect(siteUrl({ ...env, SITE_URL: '' })).toBe('https://x.vercel.app')
    expect(siteUrl({ NEXTAUTH_URL: 'https://y.co/' })).toBe('https://y.co')
  })
})

describe('mapa del sitio y robots', () => {
  it('el mapa lista direcciones absolutas, sin repetir y sin páginas privadas o de demostración', () => {
    vi.stubEnv('SITE_URL', 'https://propio.co')
    const urls = sitemap().map((u) => u.url)
    expect(new Set(urls).size).toBe(urls.length)
    expect(urls).toHaveLength(TODAS.length + 4)
    for (const u of urls) expect(u).toMatch(/^https:\/\/propio\.co\//)
    expect(urls.join(' ')).not.toMatch(/\/(admin|portal|api|login|catalogo|solicitar|e)(\/|\s|$)/)
  })
  it('robots anuncia el mapa y no bloquea ninguna página que deba posicionar', () => {
    vi.stubEnv('SITE_URL', 'https://propio.co')
    const r = robots()
    expect(r.sitemap).toBe('https://propio.co/sitemap.xml')
    const bloqueadas = [r.rules].flat().flatMap((x) => [x.disallow ?? []].flat())
    for (const { path } of rutasIndexables()) expect(bloqueadas.some((b) => path.startsWith(b))).toBe(false)
  })
  it('las tiendas de las empresas (/e/…) salen con noindex y las demás páginas no', () => {
    expect(proxy(new NextRequest('https://x.co/e/demo/catalogo')).headers.get('x-robots-tag')).toBe('noindex')
    expect(proxy(new NextRequest('https://x.co/software/inventario-y-bodegas')).headers.get('x-robots-tag')).toBeNull()
  })
})

describe('textos para Google', () => {
  it.each([...TODAS, HOME, GUIAS_INDICE].map((p) => [p.title, p.description]))('«%s» cabe en el resultado', (title, description) => {
    expect(title.length).toBeLessThanOrEqual(61)
    expect(description.length).toBeGreaterThanOrEqual(90)
    expect(description.length).toBeLessThanOrEqual(160)
  })
  it('no hay títulos, descripciones ni búsquedas repetidas entre páginas', () => {
    for (const campo of ['title', 'description', 'h1', 'busqueda'] as const) expect(new Set(TODAS.map((p) => p[campo])).size).toBe(TODAS.length)
  })
  it('todos los enlaces relacionados existen y no apuntan a la misma página', () => {
    for (const p of TODAS) for (const r of p.relacionadas) {
      expect(paginaPorRuta(r), `${p.slug} → ${r}`).toBeDefined()
      expect(paginaPorRuta(r)).not.toBe(p)
    }
  })
  it('cada página declara su propia dirección canónica', () => {
    expect(pageMetadata({ title: 't', description: 'd', path: '/guias' }).alternates?.canonical).toBe('/guias')
  })
})

describe('ejemplos numéricos de las guías', () => {
  const texto = (slug: string) => JSON.stringify(GUIAS.find((g) => g.slug === slug))
  const cop = (n: number) => Math.round(n).toLocaleString('es-CO')
  it('precio de venta', () => {
    const t = texto('calcular-precio-de-venta')
    const precio = 60_000 / 0.7
    expect(cop(precio)).toBe('85.714')
    for (const n of [60_000 * 1.3, precio, precio * 1.19, precio * 0.9]) expect(t).toContain(cop(n))
    expect((1 - 60 / 78) * 100).toBeCloseTo(23.1, 1)
    expect((1 - 60_000 / (precio * 0.9)) * 100).toBeCloseTo(22.2, 1)
  })
  it('punto de reorden', () => {
    const seguridad = 1 * 12 - (48 / 96) * 8
    expect(seguridad).toBe(8)
    expect((48 / 96) * 8 + seguridad).toBe(12)
    expect(texto('punto-de-reorden')).toContain('= 12 juegos')
  })
  it('exactitud del conteo', () => {
    expect((46 / 50) * 100).toBe(92)
    expect(texto('conteo-fisico-de-inventario')).toContain('92 %')
  })
})
