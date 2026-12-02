import type { Metadata } from 'next'
import { PublicShell } from '@/components/public/public-shell'
import { UnsubscribeButton } from './unsubscribe-button'

export const metadata: Metadata = { title: 'Dejar de recibir recordatorios', robots: { index: false } }

// La baja se confirma con un botón (POST), no al abrir el enlace: así un antivirus o una vista previa
// del correo que abra el enlace no da de baja al cliente sin que lo decida.
export default async function BajaPage({ searchParams }: { searchParams: Promise<{ c?: string; t?: string }> }) {
  const { c, t } = await searchParams
  return (
    <PublicShell>
      <div className="mx-auto max-w-md space-y-4 rounded-lg border bg-card p-6">
        <h1 className="text-xl font-semibold">Recordatorios de cotizaciones</h1>
        {c && t ? (
          <>
            <p className="text-sm text-muted-foreground">
              Si ya no quiere recibir recordatorios sobre sus cotizaciones, confirme aquí. Seguiremos respondiendo las solicitudes que usted nos haga.
            </p>
            <UnsubscribeButton c={c} t={t} />
          </>
        ) : (
          <p className="text-sm">El enlace está incompleto. Use el enlace del mensaje que recibió.</p>
        )}
      </div>
    </PublicShell>
  )
}
