import { Suspense } from 'react'
import type { Metadata } from 'next'
import { PublicShell } from '@/components/public/public-shell'
import { RequestForm } from './request-form'
import { NO_INDEX } from '@/lib/seo'

export const metadata: Metadata = { title: 'Solicitar cotización', description: 'Cotice repuestos y reciba el precio en segundos si hay existencias.', robots: NO_INDEX }

export default function SolicitarPage() {
  return (
    <PublicShell>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Cargando…</p>}>
        <RequestForm />
      </Suspense>
    </PublicShell>
  )
}
