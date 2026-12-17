import { NextResponse } from 'next/server'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, serverError } from '@/lib/api'
import { retryInbox } from '@/lib/canales/servicio'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Reintenta un aviso de una tienda que quedó con error (channels.operate). No duplica pedidos. */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('channels.operate')
  if (!g.ok) return g.response
  const { id } = await params
  try {
    const r = await retryInbox(id)
    await audit(g.user, 'REINTENTAR_AVISO_CANAL', 'WebhookInbox', id, { resultado: r.status })
    if (r.status === 'ERROR') return badRequest(r.message, 409)
    return NextResponse.json({ message: r.message })
  } catch (e) {
    return serverError('Error reintentando aviso de canal', e)
  }
}
