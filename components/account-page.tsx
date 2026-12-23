import type { ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { BrandLogo } from '@/components/brand-logo'

/** Marco de las páginas de contraseña (sin sesión). */
export function AccountPage({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <main className="min-h-screen bg-background">
      <header className="brand-gradient">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-5 py-5">
          <BrandLogo />
          <Link href="/login" className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-2 text-sm font-medium text-white hover:bg-white/20">
            <ArrowLeft className="h-4 w-4" /> Iniciar sesión
          </Link>
        </div>
      </header>
      <div className="mx-auto max-w-md px-5 py-12">
        <div className="surface-card p-6 sm:p-8">
          <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">{description}</p>
          <div className="mt-6">{children}</div>
        </div>
      </div>
    </main>
  )
}
