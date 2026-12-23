import { Suspense } from 'react'
import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { getUserState } from '@/lib/authz'
import { homeFor } from '@/lib/rbac'
import { BrandLogo } from '@/components/brand-logo'
import { ThemeToggle } from '@/components/theme-toggle'
import { CompanyRegisterForm } from './company-form'
import { pageMetadata } from '@/lib/seo'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = pageMetadata({
  title: 'Registre su empresa o tienda en línea | CarSystem360',
  description: 'Registre su almacén, distribuidora o tienda en línea en CarSystem360 con el RUT y, si es empresa, la Cámara de Comercio.',
  path: '/registro-empresa',
})

export default async function RegistroEmpresaPage() {
  const state = await getUserState()
  if (state.status === 'ok') redirect(homeFor(state.user.role))

  return (
    <main className="min-h-screen bg-background">
      <header className="brand-gradient">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-5">
          <BrandLogo />
          <Link href="/login" className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-2 text-sm font-medium text-white hover:bg-white/20">
            <ArrowLeft className="h-4 w-4" /> Volver al inicio de sesión
          </Link>
        </div>
        <div className="mx-auto max-w-5xl px-5 pb-20 pt-4 text-white">
          <h1 className="text-3xl font-bold tracking-tight">Registre su empresa o tienda en línea</h1>
          <p className="mt-2 max-w-2xl text-sm text-white/75">
            Cada empresa tiene su propio espacio de datos. El administrador de la plataforma revisa los documentos y aprueba la
            solicitud; cuando la apruebe le avisamos por correo y podrá ingresar con el usuario que cree aquí.
          </p>
        </div>
      </header>
      <div className="relative mx-auto -mt-12 max-w-3xl px-5 pb-16">
        <div className="surface-card p-6 sm:p-8">
          <div className="mb-2 flex justify-end">
            <ThemeToggle />
          </div>
          <Suspense fallback={<p className="text-sm text-muted-foreground">Cargando…</p>}>
            <CompanyRegisterForm />
          </Suspense>
        </div>
      </div>
    </main>
  )
}
