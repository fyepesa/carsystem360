import { redirect } from 'next/navigation'

// La bandeja del asesor vive dentro de Atención y Comunicaciones; esta ruta queda como acceso directo
// (enlaces de notificaciones ya enviadas y marcadores).
export default function BandejaPage() {
  redirect('/admin/atencion?vista=bandeja')
}
