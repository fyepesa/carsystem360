'use client'

import { Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'

export function PrintButton({ label = 'Imprimir', variant }: { label?: string; variant?: 'outline' }) {
  return <Button type="button" variant={variant} size={variant ? 'sm' : undefined} onClick={() => window.print()}><Printer /> {label}</Button>
}
