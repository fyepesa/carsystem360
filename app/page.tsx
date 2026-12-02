import { redirect } from 'next/navigation'
import { getUserState } from '@/lib/authz'
import { homeFor } from '@/lib/rbac'

export const dynamic = 'force-dynamic'

/** Punto de entrada: envía a cada persona a su espacio según la sesión y el rol. */
export default async function Home() {
  const state = await getUserState()
  if (state.status === 'ok') redirect(homeFor(state.user.role))
  if (state.status === 'inactive') redirect('/login?motivo=inactivo')
  // Visitantes sin sesión: catálogo público (clientes). El personal entra por "Ingresar".
  redirect('/catalogo')
}
