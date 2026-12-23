import type { Metadata } from 'next'
import { AccountPage } from '@/components/account-page'
import { ResetForm } from './reset-form'

export const metadata: Metadata = { title: 'Definir contraseña', robots: { index: false } }

export default function RestablecerPage() {
  return (
    <AccountPage title="Defina su contraseña" description="Elija una contraseña de al menos 8 caracteres. Las sesiones que tenga abiertas se cerrarán.">
      <ResetForm />
    </AccountPage>
  )
}
