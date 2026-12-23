import type { Metadata, Viewport } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'
import { Providers } from '@/components/providers'
import { Toaster } from '@/components/ui/sonner'
import { ChunkLoadErrorHandler } from '@/components/chunk-load-error-handler'
import { siteUrl } from '@/lib/seo'

const inter = Inter({ subsets: ['latin'], variable: '--font-sans', display: 'swap' })

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  // Código de Google Search Console (método «Etiqueta HTML»): solo el valor de content.
  verification: { google: process.env.GOOGLE_SITE_VERIFICATION || undefined },
  title: {
    default: 'CARSYSTEM 360° · Plataforma de gestión',
    template: '%s · CARSYSTEM 360°',
  },
  description:
    'Plataforma integral de Carsystem Repuestos S.A.S.: CRM, inventario, cotizaciones, ventas, logística y servicio al cliente en un solo lugar.',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: '/favicon.svg',
    apple: '/icon-192.png',
  },
  appleWebApp: {
    capable: true,
    title: 'CARSYSTEM 360°',
    statusBarStyle: 'default',
  },
  openGraph: {
    title: 'CARSYSTEM 360°',
    description: 'Plataforma integral de gestión para Carsystem Repuestos S.A.S.',
    images: ['/og-image.png'],
  },
}

export const viewport: Viewport = {
  themeColor: '#1e3a5f',
  width: 'device-width',
  initialScale: 1,
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es-CO" suppressHydrationWarning>
      <body className={`${inter.variable} font-sans`}>
        <Providers>
          {children}
          <Toaster />
          {/* IMPORTANT: Do not remove — handles chunk loading race conditions in the dev server */}
          <ChunkLoadErrorHandler />
        </Providers>
      </body>
    </html>
  )
}
