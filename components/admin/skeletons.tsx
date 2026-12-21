// Esqueleto de los tableros (Dashboard e Inteligencia de negocios): se ve mientras llegan los datos y el
// JavaScript de los gráficos, con la misma silueta del contenido final para que nada «salte».
import { Skeleton } from '@/components/ui/skeleton'

/** Silueta de un tablero: indicadores y gráficos. */
export function DashboardSkeleton() {
  return (
    <div className="space-y-4 px-4 py-5 sm:px-6 lg:px-8" aria-busy="true" aria-live="polite">
      <span className="sr-only">Calculando indicadores…</span>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24 rounded-xl" />
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Skeleton className="h-72 rounded-xl lg:col-span-2" />
        <Skeleton className="h-72 rounded-xl" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-64 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    </div>
  )
}
