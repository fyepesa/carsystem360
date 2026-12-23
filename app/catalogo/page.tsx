import { Suspense } from 'react'
import type { Metadata } from 'next'
import { PublicShell } from '@/components/public/public-shell'
import { CatalogView } from './catalog-view'
import { NO_INDEX } from '@/lib/seo'

export const metadata: Metadata = { title: 'Catálogo de repuestos', description: 'Repuestos por marca, línea y año con precio y existencias.', robots: NO_INDEX }

export default function CatalogoPage() {
  return (
    <PublicShell>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Cargando catálogo…</p>}>
        <CatalogView />
      </Suspense>
    </PublicShell>
  )
}
