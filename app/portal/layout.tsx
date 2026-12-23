import Link from 'next/link'
import { requireCustomer } from '@/lib/authz'
import { BrandLogo } from '@/components/brand-logo'
import { ThemeToggle } from '@/components/theme-toggle'
import { ChangePasswordButton } from '@/components/change-password-dialog'
import { SignOutButton } from '@/components/sign-out-button'

export const dynamic = 'force-dynamic'

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const user = await requireCustomer()
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="sticky top-0 z-30 bg-navy/95 text-white shadow-elevated backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-3 px-4">
          <Link href="/portal" aria-label="Inicio del portal">
            <BrandLogo />
          </Link>
          <div className="flex items-center gap-2">
            <span className="hidden text-sm text-white/80 sm:inline">{user.name}</span>
            <ThemeToggle className="text-white hover:bg-white/10 hover:text-white" />
            <ChangePasswordButton />
            <SignOutButton className="bg-white/10 text-white" />
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-8">{children}</main>
      <footer className="py-6 text-center text-xs text-muted-foreground">Carsystem Repuestos S.A.S. © 2026 · Portal de clientes · <Link href="/privacidad" className="underline">Política de datos</Link> · <Link href="/privacidad#solicitud" className="underline">Consultar, corregir o suprimir mis datos</Link></footer>
    </div>
  )
}
