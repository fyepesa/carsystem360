'use client'

import { useState } from 'react'
import Link from 'next/link'
import { getSession, signIn } from 'next-auth/react'
import { AlertTriangle, ChevronDown, Clock, Eye, EyeOff, Info, Lock, LogIn, Mail, UserX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { homeFor, isStaffRole } from '@/lib/rbac'

const DEMO_ACCOUNTS: { role: string; email: string }[] = [
  { role: 'Administrador', email: 'admin@carsystem.com' },
  { role: 'Gerencia', email: 'gerencia@carsystem.com' },
  { role: 'Coordinación comercial', email: 'coordinacion@carsystem.com' },
  { role: 'Asesor comercial', email: 'asesor@carsystem.com' },
  { role: 'Bodega', email: 'bodega@carsystem.com' },
  { role: 'Logística', email: 'logistica@carsystem.com' },
  { role: 'Marketing', email: 'marketing@carsystem.com' },
  { role: 'Cliente (portal)', email: 'cliente@carsystem.com' },
]
// El panel de cuentas demo solo aparece si se activa explícitamente (nunca en producción con datos reales).
const DEMO_PASSWORD = process.env.NEXT_PUBLIC_DEMO_PASSWORD ?? ''
const SHOW_DEMO = process.env.NEXT_PUBLIC_SHOW_DEMO_ACCOUNTS === 'true' && DEMO_PASSWORD !== ''

const NOTICES: Record<string, { tone: 'info' | 'warn' | 'error'; icon: typeof Info; text: string }> = {
  sesion: { tone: 'warn', icon: Clock, text: 'Su sesión expiró o no ha iniciado sesión. Ingrese nuevamente para continuar.' },
  inactivo: { tone: 'error', icon: UserX, text: 'Su usuario está inactivo. Comuníquese con el administrador del sistema.' },
  salida: { tone: 'info', icon: Info, text: 'Cerró sesión correctamente.' },
}

function errorMessage(code?: string | null): string {
  if (!code) return ''
  if (code === 'inactivo') return NOTICES.inactivo.text
  if (code === 'empresa_pendiente') return 'La solicitud de registro de su empresa está en revisión. Le avisaremos por correo cuando el administrador la apruebe.'
  if (code === 'empresa_rechazada') return 'La solicitud de registro de su empresa no fue aprobada. Revise el correo que le enviamos con el motivo.'
  if (code === 'empresa_suspendida') return 'El acceso de su empresa está suspendido. Comuníquese con el administrador de la plataforma.'
  if (code === 'limite') return 'Demasiados intentos de ingreso. Espere unos minutos e intente de nuevo.'
  if (code === 'credentials' || code === 'CredentialsSignin') return 'Correo o contraseña incorrectos. Verifique sus datos e intente de nuevo.'
  return 'No fue posible iniciar sesión. Intente nuevamente en unos segundos.'
}

/** Solo se aceptan rutas internas que correspondan al espacio del rol (evita redirecciones abiertas). */
function safeTarget(callbackUrl: string, role?: string | null): string {
  const home = homeFor(role)
  const cb = callbackUrl ?? ''
  if (!cb.startsWith('/') || cb.startsWith('//')) return home
  if (isStaffRole(role) && cb.startsWith('/admin')) return cb
  if (!isStaffRole(role) && cb.startsWith('/portal')) return cb
  return home
}

const toneClass: Record<string, string> = {
  info: 'bg-electric/10 text-electric dark:text-blue-300',
  warn: 'bg-orange/10 text-orange-dark dark:text-orange-light',
  error: 'bg-destructive/10 text-destructive',
}

export function LoginForm({ motivo, callbackUrl, errorCode }: { motivo: string; callbackUrl: string; errorCode: string }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(errorMessage(errorCode))
  const [demoOpen, setDemoOpen] = useState(false)
  const notice = NOTICES?.[motivo ?? '']

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError('')
    if (!email.trim() || !password) {
      setError('Ingrese su correo y su contraseña.')
      return
    }
    setLoading(true)
    try {
      const res = await signIn('credentials', { email: email.trim().toLowerCase(), password, redirect: false })
      if (!res || res.error) {
        setError(errorMessage(res?.code ?? res?.error ?? 'error'))
        setLoading(false)
        return
      }
      const session = await getSession()
      const role = session?.user?.role ?? null
      window.location.assign(safeTarget(callbackUrl, role))
    } catch (err) {
      console.error('Error al iniciar sesión', err)
      setError('No fue posible conectar con el servidor. Revise su conexión.')
      setLoading(false)
    }
  }

  return (
    <div className="animate-fade-in">
      <h2 className="text-2xl font-bold tracking-tight text-foreground">Bienvenido de nuevo</h2>
      <p className="mt-1.5 text-sm text-muted-foreground">Ingrese con su correo corporativo o de cliente para continuar.</p>

      {notice && !error && (
        <div className={`mt-6 flex items-start gap-2.5 rounded-lg px-3.5 py-3 text-sm ${toneClass[notice.tone]}`} role="status">
          <notice.icon className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{notice.text}</span>
        </div>
      )}
      {error && (
        <div className={`mt-6 flex items-start gap-2.5 rounded-lg px-3.5 py-3 text-sm ${toneClass.error}`} role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
        <div className="space-y-1.5">
          <Label htmlFor="email">Correo electrónico</Label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="email"
              type="email"
              autoComplete="email"
              placeholder="nombre@carsystem.com"
              className="pl-10"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="password">Contraseña</Label>
          <div className="relative">
            <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="password"
              type={show ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="••••••••"
              className="pl-10 pr-10"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button
              type="button"
              onClick={() => setShow((s) => !s)}
              className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label={show ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            >
              {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>
        <Button type="submit" className="h-11 w-full bg-navy text-white hover:bg-navy-800 dark:bg-electric dark:hover:bg-electric-dark" loading={loading}>
          {!loading && <LogIn />}
          {loading ? 'Verificando…' : 'Iniciar sesión'}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted-foreground">
        ¿Es cliente y aún no tiene cuenta?{' '}
        <Link href="/registro" className="font-semibold text-electric hover:underline">
          Regístrese aquí
        </Link>
      </p>
      <p className="mt-2 text-center text-sm text-muted-foreground">
        ¿Tiene una empresa o una tienda en línea?{' '}
        <Link href="/registro-empresa" className="font-semibold text-electric hover:underline">
          Registre su empresa
        </Link>
      </p>
      <p className="mt-2 text-center text-sm text-muted-foreground">
        ¿Solo quiere cotizar?{' '}
        <Link href="/catalogo" className="font-semibold text-electric hover:underline">
          Vea el catálogo sin registrarse
        </Link>
      </p>

      {SHOW_DEMO && (
      <div className="mt-8 rounded-xl bg-muted/60 p-1">
        <button
          type="button"
          onClick={() => setDemoOpen((o) => !o)}
          className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm font-medium text-foreground hover:bg-muted"
          aria-expanded={demoOpen}
        >
          <span className="flex items-center gap-2">
            <Info className="h-4 w-4 text-electric" /> Cuentas de demostración por rol
          </span>
          <ChevronDown className={`h-4 w-4 transition-transform ${demoOpen ? 'rotate-180' : ''}`} />
        </button>
        {demoOpen && (
          <div className="px-3 pb-3 pt-1">
            <p className="mb-2 text-xs text-muted-foreground">
              Contraseña común: <code className="rounded bg-background px-1.5 py-0.5 font-semibold text-foreground">{DEMO_PASSWORD}</code>. Toque una cuenta para completar el formulario.
            </p>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {DEMO_ACCOUNTS.map((a) => (
                <button
                  key={a.email}
                  type="button"
                  onClick={() => {
                    setEmail(a.email)
                    setPassword(DEMO_PASSWORD)
                    setError('')
                  }}
                  className="rounded-lg bg-background px-3 py-2 text-left shadow-sm transition hover:shadow-md"
                >
                  <span className="block text-xs font-semibold text-foreground">{a.role}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{a.email}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      )}
    </div>
  )
}
