'use client'

import { useState } from 'react'
import Link from 'next/link'
import { signIn } from 'next-auth/react'
import { AlertTriangle, Lock, Mail, MapPin, Phone, User, UserPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Field = 'name' | 'email' | 'phone' | 'city' | 'password' | 'confirmPassword'

const FIELDS: { key: Field; label: string; type: string; icon: typeof User; placeholder: string; auto: string }[] = [
  { key: 'name', label: 'Nombre completo o razón social', type: 'text', icon: User, placeholder: 'Ej. Taller El Pistón', auto: 'name' },
  { key: 'email', label: 'Correo electrónico', type: 'email', icon: Mail, placeholder: 'correo@ejemplo.com', auto: 'email' },
  { key: 'phone', label: 'Teléfono / WhatsApp', type: 'tel', icon: Phone, placeholder: '300 000 0000', auto: 'tel' },
  { key: 'city', label: 'Ciudad', type: 'text', icon: MapPin, placeholder: 'Medellín', auto: 'address-level2' },
  { key: 'password', label: 'Contraseña', type: 'password', icon: Lock, placeholder: 'Mínimo 8 caracteres', auto: 'new-password' },
  { key: 'confirmPassword', label: 'Confirmar contraseña', type: 'password', icon: Lock, placeholder: 'Repita la contraseña', auto: 'new-password' },
]

export function RegisterForm() {
  const [values, setValues] = useState<Record<Field, string>>({ name: '', email: '', phone: '', city: '', password: '', confirmPassword: '' })
  const [consent, setConsent] = useState(false)
  const [promos, setPromos] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError('')
    if (values.name.trim().length < 2) return setError('Ingrese su nombre completo.')
    if (!/^\S+@\S+\.\S+$/.test(values.email.trim())) return setError('Ingrese un correo electrónico válido.')
    if (values.password.length < 8) return setError('La contraseña debe tener al menos 8 caracteres.')
    if (values.password !== values.confirmPassword) return setError('Las contraseñas no coinciden.')
    if (!consent) return setError('Debe autorizar el tratamiento de datos personales para crear la cuenta.')

    setLoading(true)
    try {
      const res = await fetch('/api/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: values.name.trim(),
          email: values.email.trim().toLowerCase(),
          password: values.password,
          phone: values.phone.trim() || undefined,
          city: values.city.trim() || undefined,
          dataConsent: consent,
          promoConsent: promos,
        }),
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setError(body?.error ?? 'No fue posible crear la cuenta.')
        setLoading(false)
        return
      }
      const login = await signIn('credentials', { email: values.email.trim().toLowerCase(), password: values.password, redirect: false })
      if (!login || login.error) {
        window.location.assign('/login')
        return
      }
      window.location.assign('/portal')
    } catch (err) {
      console.error('Error en el registro', err)
      setError('No fue posible conectar con el servidor. Intente de nuevo.')
      setLoading(false)
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      {error && (
        <div className="flex items-start gap-2.5 rounded-lg bg-destructive/10 px-3.5 py-3 text-sm text-destructive" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {FIELDS.map((f) => (
          <div key={f.key} className={`space-y-1.5 ${f.key === 'name' || f.key === 'email' ? 'sm:col-span-2' : ''}`}>
            <Label htmlFor={f.key}>{f.label}</Label>
            <div className="relative">
              <f.icon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id={f.key}
                name={f.key}
                type={f.type}
                autoComplete={f.auto}
                placeholder={f.placeholder}
                className="pl-10"
                value={values[f.key]}
                onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
              />
            </div>
          </div>
        ))}
      </div>
      <label className="flex cursor-pointer items-start gap-2.5 rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-[#2563eb]"
        />
        <span>
          Autorizo a Carsystem Repuestos S.A.S. a tratar mis datos personales para gestionar mi cuenta, cotizaciones,
          pedidos y facturas, conforme a la Ley 1581 de 2012 y la{' '}
          <a href="/privacidad" target="_blank" rel="noopener" className="font-medium text-primary underline" onClick={(e) => e.stopPropagation()}>
            política de tratamiento de datos
          </a>
          . Puedo conocer, actualizar, rectificar o suprimir mis datos en cualquier momento.
        </span>
      </label>
      <label className="flex cursor-pointer items-start gap-2.5 rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">
        <input
          type="checkbox"
          checked={promos}
          onChange={(e) => setPromos(e.target.checked)}
          className="mt-0.5 h-4 w-4 shrink-0 accent-[#2563eb]"
        />
        <span>Quiero recibir ofertas y promociones en mi correo (opcional; puedo darme de baja desde cualquier correo).</span>
      </label>
      <Button type="submit" className="h-11 w-full bg-navy text-white hover:bg-navy-800 dark:bg-electric dark:hover:bg-electric-dark" loading={loading}>
        {!loading && <UserPlus />}
        {loading ? 'Creando cuenta…' : 'Crear cuenta de cliente'}
      </Button>
      <p className="text-center text-sm text-muted-foreground">
        ¿Ya tiene cuenta?{' '}
        <Link href="/login" className="font-semibold text-electric hover:underline">
          Inicie sesión
        </Link>
      </p>
    </form>
  )
}
