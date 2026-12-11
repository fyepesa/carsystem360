// Next.js llama a onRequestError con cada error no controlado del servidor (páginas, componentes de
// servidor, rutas API y acciones). Se guarda en el monitoreo (Configuración → Monitoreo) y dispara el
// aviso horario. Los errores controlados de las rutas API llegan por serverError (lib/api.ts).
import type { Instrumentation } from 'next'

export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { registrarError } = await import('@/lib/monitoreo')
  const digest = err && typeof err === 'object' && 'digest' in err ? String((err as { digest?: unknown }).digest ?? '') || null : null
  await registrarError(`${context.routeType} ${context.routePath}`, err, { ruta: request.path, metodo: request.method, digest })
}
