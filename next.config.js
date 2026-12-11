/** @type {import('next').NextConfig} */

const isDev = process.env.NODE_ENV !== 'production'

// Política de contenido: solo recursos propios, más los mosaicos del mapa (OpenStreetMap) y la barra
// de Vercel en las vistas previas. Next.js usa scripts en línea para hidratar la página, por eso
// script-src mantiene 'unsafe-inline' (sin nonces, las páginas pueden seguir en caché).
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''} https://vercel.live`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://tile.openstreetmap.org https://vercel.live https://vercel.com",
  "font-src 'self' data: https://vercel.live",
  `connect-src 'self' https://vercel.live wss://ws-us3.pusher.com${isDev ? ' ws:' : ''}`,
  "frame-src 'self' https://vercel.live",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  // Solo en Vercel (siempre HTTPS): en una instalación local con «yarn start» por HTTP rompería los recursos.
  ...(process.env.VERCEL ? ['upgrade-insecure-requests'] : []),
].join('; ')

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
]

const nextConfig = {
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  // Los errores de tipos detienen el build: nada con errores de TypeScript llega a producción.
  images: { unoptimized: true },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // Las respuestas de la API nunca se guardan en cachés intermedias.
      { source: '/api/:path*', headers: [{ key: 'Cache-Control', value: 'no-store' }] },
    ]
  },
}

module.exports = nextConfig
