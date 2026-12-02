import Link from 'next/link'
import { Compass } from 'lucide-react'

export default function NotFound() {
  return (
    <main className="grid min-h-screen place-items-center bg-background px-4">
      <div className="surface-card max-w-md p-8 text-center">
        <Compass className="mx-auto h-10 w-10 text-electric" />
        <h1 className="mt-4 text-xl font-bold">Página no encontrada</h1>
        <p className="mt-2 text-sm text-muted-foreground">La dirección que buscó no existe o fue movida.</p>
        <Link href="/" className="mt-6 inline-flex rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-sm transition hover:opacity-90">
          Ir al inicio
        </Link>
      </div>
    </main>
  )
}
