import { NextResponse } from 'next/server'
import { parseBody, serverError } from '@/lib/api'
import { clientIp, sharedRateLimit } from '@/lib/rate-limit'
import { registroSchema, documentRequirements, DOCUMENT_KINDS } from '@/lib/plataforma/registro-rules'
import { RegistroError, crearSolicitud } from '@/lib/plataforma/registro'

export const dynamic = 'force-dynamic'

/** Paso 1 del registro de una empresa: datos del formulario. Devuelve la clave para subir los documentos. */
export async function POST(req: Request) {
  const ip = clientIp(req)
  const rl = await sharedRateLimit(`registro-empresa:${ip}`, 5, 60 * 60_000)
  if (!rl.ok) return NextResponse.json({ error: `Demasiados registros desde esta conexión. Intente en ${Math.ceil(rl.retryAfterSec / 60)} min.` }, { status: 429 })
  const body = await parseBody(req, registroSchema)
  if (!body.ok) return body.response
  try {
    const r = await crearSolicitud(body.data, ip)
    const documentos = documentRequirements(body.data.kind, body.data.personType).map((d) => ({ ...d, label: DOCUMENT_KINDS[d.kind] }))
    return NextResponse.json({ id: r.id, code: r.code, clave: r.token, documentos }, { status: 201 })
  } catch (e) {
    if (e instanceof RegistroError) return NextResponse.json({ error: e.message }, { status: e.status })
    return serverError('Error en el registro de empresa', e)
  }
}
