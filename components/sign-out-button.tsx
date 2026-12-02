'use client'

import { useState } from 'react'
import { signOut } from 'next-auth/react'
import { LogOut, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'

export function SignOutButton({ className }: { className?: string }) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => {
        setBusy(true)
        signOut({ redirectTo: '/login?motivo=salida' }).catch((e: unknown) => {
          console.error('Error al cerrar sesión', e)
          setBusy(false)
        })
      }}
      className={cn(
        'inline-flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm font-medium text-foreground transition hover:bg-destructive hover:text-white disabled:opacity-60',
        className,
      )}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
      Cerrar sesión
    </button>
  )
}
