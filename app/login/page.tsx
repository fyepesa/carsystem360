import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { CheckCircle2, FileText, Truck, Users, Warehouse } from 'lucide-react'
import { getUserState } from '@/lib/authz'
import { homeFor } from '@/lib/rbac'
import { BrandLogo } from '@/components/brand-logo'
import { ThemeToggle } from '@/components/theme-toggle'
import { LoginForm } from './login-form'
import { NO_INDEX } from '@/lib/seo'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Iniciar sesión', robots: NO_INDEX }

const FEATURES = [
  { icon: Users, text: 'Clientes, interacciones y seguimiento comercial en un solo lugar' },
  { icon: FileText, text: 'Cotizaciones con trazabilidad desde el primer contacto' },
  { icon: Warehouse, text: 'Inventario con conteos físicos y diferencias controladas' },
  { icon: Truck, text: 'Pedidos, entregas y servicio posventa conectados' },
]

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ motivo?: string; callbackUrl?: string; error?: string; code?: string }>
}) {
  const sp = (await searchParams) ?? {}
  const state = await getUserState()
  if (state.status === 'ok') redirect(homeFor(state.user.role))

  return (
    <main className="grid min-h-screen lg:grid-cols-[1.05fr_1fr]">
      <section className="brand-gradient relative hidden flex-col justify-between overflow-hidden p-10 text-white lg:flex xl:p-14">
        <BrandLogo />
        <div className="max-w-md">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-white/60">Plataforma de gestión integral</p>
          <h1 className="mt-4 text-4xl font-bold leading-tight tracking-tight xl:text-[44px]">
            Toda la operación de repuestos, vista en <span className="text-orange">360°</span>.
          </h1>
          <ul className="mt-8 space-y-4">
            {FEATURES.map((f) => (
              <li key={f.text} className="flex items-start gap-3 text-sm text-white/85">
                <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-md bg-white/10">
                  <f.icon className="h-4 w-4" />
                </span>
                {f.text}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex items-center gap-2 text-xs text-white/50">
          <CheckCircle2 className="h-3.5 w-3.5" /> Carsystem Repuestos S.A.S. · Medellín, Colombia · © 2026
        </div>
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full border border-white/10" />
        <div className="pointer-events-none absolute -right-10 -top-10 h-44 w-44 rounded-full border border-white/10" />
      </section>

      <section className="relative flex items-center justify-center bg-background px-5 py-10 sm:px-10">
        <ThemeToggle className="absolute right-4 top-4" />
        <div className="w-full max-w-md">
          <div className="mb-8 lg:hidden">
            <BrandLogo tone="dark" />
          </div>
          <LoginForm motivo={sp?.motivo ?? ''} callbackUrl={sp?.callbackUrl ?? ''} errorCode={sp?.code ?? sp?.error ?? ''} />
        </div>
      </section>
    </main>
  )
}
