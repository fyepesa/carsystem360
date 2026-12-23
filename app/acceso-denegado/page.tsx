import type { Metadata } from 'next'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft, ShieldX } from 'lucide-react'
import { getUserState } from '@/lib/authz'
import { homeFor, roleName } from '@/lib/rbac'
import { BrandLogo } from '@/components/brand-logo'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Acceso denegado', robots: { index: false } }

export default async function AccesoDenegadoPage() {
  const state = await getUserState()
  if (state.status === 'anon') redirect('/login?motivo=sesion')
  if (state.status === 'inactive') redirect('/login?motivo=inactivo')
  const user = state.user

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background px-5 py-12">
      <BrandLogo tone="dark" className="mb-10" />
      <div className="surface-card w-full max-w-md p-8 text-center">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-destructive/10 text-destructive">
          <ShieldX className="h-7 w-7" />
        </span>
        <h1 className="mt-5 text-2xl font-bold tracking-tight">Acceso denegado</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Su rol <strong className="text-foreground">{roleName(user.role)}</strong> no tiene permiso para consultar esta
          sección. Si considera que debería tener acceso, solicítelo al administrador.
        </p>
        <Link
          href={homeFor(user.role)}
          className="mt-6 inline-flex h-10 items-center gap-2 rounded-lg bg-navy px-4 text-sm font-medium text-white shadow-sm transition hover:bg-navy-800 dark:bg-electric"
        >
          <ArrowLeft className="h-4 w-4" /> Volver a mi inicio
        </Link>
      </div>
    </main>
  )
}
