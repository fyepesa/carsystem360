import { redirect } from 'next/navigation'

// Los indicadores viven dentro de Inteligencia de Negocios; esta ruta queda como acceso directo.
export default function IndicadoresPage() {
  redirect('/admin/bi?vista=indicadores')
}
