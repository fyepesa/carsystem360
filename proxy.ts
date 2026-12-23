// Multiempresa para visitantes SIN sesión (catálogo público, solicitudes, privacidad, webhooks de tiendas):
//   /e/<slug>/catalogo → muestra /catalogo de esa empresa y recuerda la empresa en una cookie, para que los
//   enlaces y formularios siguientes (/solicitar, /api/publico/...) sigan en la misma empresa.
// La cabecera x-cs360-empresa SOLO la pone este archivo: la que envíe el navegador se descarta.
// Con sesión iniciada manda siempre la empresa del usuario (lib/plataforma/tenancy.ts).
import { NextResponse, type NextRequest } from 'next/server'

const HEADER = 'x-cs360-empresa'
const COOKIE = 'cs360_empresa'
const SLUG = /^[a-z0-9-]{2,40}$/

export function proxy(req: NextRequest) {
  const headers = new Headers(req.headers)
  headers.delete(HEADER)

  const m = req.nextUrl.pathname.match(/^\/e\/([a-z0-9-]{2,40})(\/.*)?$/)
  if (m) {
    const slug = m[1]
    const url = req.nextUrl.clone()
    url.pathname = m[2] && m[2] !== '/' ? m[2] : '/catalogo'
    if (slug !== 'principal') headers.set(HEADER, slug)
    const res = NextResponse.rewrite(url, { request: { headers } })
    // Las tiendas de las empresas no se indexan todavía: sus enlaces internos dependen de una cookie que Google no usa.
    res.headers.set('X-Robots-Tag', 'noindex')
    // Los webhooks no necesitan cookie; las páginas sí (navegación posterior sin el prefijo).
    if (!url.pathname.startsWith('/api/')) {
      if (slug === 'principal') res.cookies.delete(COOKIE)
      else res.cookies.set(COOKIE, slug, { httpOnly: true, sameSite: 'lax', secure: req.nextUrl.protocol === 'https:', path: '/', maxAge: 60 * 60 * 24 * 30 })
    }
    return res
  }

  const remembered = req.cookies.get(COOKIE)?.value
  if (remembered && SLUG.test(remembered)) headers.set(HEADER, remembered)
  return NextResponse.next({ request: { headers } })
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|ico|webp|woff2?)$).*)'],
}
