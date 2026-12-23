import type { Metadata } from 'next'
import { AccountPage } from '@/components/account-page'
import { RecoverForm } from './recover-form'
import { NO_INDEX } from '@/lib/seo'

export const metadata: Metadata = { title: 'Recuperar contraseña', robots: NO_INDEX }

export default function RecuperarPage() {
  return (
    <AccountPage title="Recupere su contraseña" description="Escriba el correo con el que ingresa y le enviaremos un enlace para definir una contraseña nueva.">
      <RecoverForm />
    </AccountPage>
  )
}
