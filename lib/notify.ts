// Avisos salientes al escenario de Make (correo al cliente, alertas internas).
// La URL del webhook vive solo en la variable de entorno MAKE_WEBHOOK_URL, nunca en el código ni en el navegador.
import { prisma } from '@/lib/db'

export type NotifyStatus = 'ENVIADO' | 'NO_CONFIGURADO' | 'ERROR'

/** Envía un evento al webhook de Make y lo registra en IntegrationEvent. Nunca lanza error. */
export async function notifyMake(eventType: string, reference: string, payload: Record<string, unknown>): Promise<NotifyStatus> {
  const url = process.env.MAKE_WEBHOOK_URL
  let status: NotifyStatus = 'NO_CONFIGURADO'
  let detail: string | undefined
  if (url) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ evento: eventType, referencia: reference, enviadoEn: new Date().toISOString(), ...payload }),
        signal: AbortSignal.timeout(6000),
      })
      status = res.ok ? 'ENVIADO' : 'ERROR'
      if (!res.ok) detail = `HTTP ${res.status}`
    } catch (e) {
      status = 'ERROR'
      detail = e instanceof Error ? e.message : 'Error de red'
    }
  }
  try {
    await prisma.integrationEvent.create({
      // El payload guardado omite datos de contacto: solo lo necesario para auditar el envío.
      data: { provider: 'make', eventType, status, reference, payload: { detalle: detail ?? null } },
    })
  } catch (e) {
    console.error('No se pudo registrar el evento de integración', e)
  }
  return status
}
