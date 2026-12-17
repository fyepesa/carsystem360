import { after, NextResponse } from 'next/server'
import { processInbox, receiveWebhook } from '@/lib/canales/servicio'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MAX_BODY = 1_000_000

/**
 * Avisos de Shopify y WooCommerce. Se verifica la firma HMAC con el secreto del canal, se guarda el aviso una
 * sola vez (clave única por canal y evento) y se responde de inmediato; el pedido se procesa después de responder.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[a-z0-9]{10,40}$/i.test(id)) return NextResponse.json({ error: 'No encontrado.' }, { status: 404 })
  const len = Number(req.headers.get('content-length') ?? 0)
  if (len > MAX_BODY) return NextResponse.json({ error: 'Aviso demasiado grande.' }, { status: 413 })
  const raw = await req.text()
  if (raw.length > MAX_BODY) return NextResponse.json({ error: 'Aviso demasiado grande.' }, { status: 413 })
  try {
    const r = await receiveWebhook(id, req.headers, raw)
    if (r.inboxId) {
      const inboxId = r.inboxId
      after(async () => {
        await processInbox(inboxId).catch((e) => console.error('Error procesando aviso de canal', inboxId, e))
      })
    }
    const msg = r.status === 401 ? 'Firma inválida.' : r.status === 404 ? 'No encontrado.' : r.status === 400 ? 'Cuerpo inválido.' : 'ok'
    return NextResponse.json({ ok: r.status === 200, ...(r.duplicate ? { duplicado: true } : {}), ...(r.status !== 200 ? { error: msg } : {}) }, { status: r.status })
  } catch (e) {
    console.error('Error recibiendo aviso de canal', e)
    // 500: la plataforma reintentará el aviso.
    return NextResponse.json({ error: 'Error interno.' }, { status: 500 })
  }
}
