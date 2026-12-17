import { NextResponse } from 'next/server'
import { z } from 'zod'
import { parseBody, serverError } from '@/lib/api'
import { RegistroError, radicar, solicitudConClave } from '@/lib/plataforma/registro'

export const dynamic = 'force-dynamic'

const schema = z.object({ clave: z.string().min(20).max(100) })

/** Paso 3: radica la solicitud (verifica documentos obligatorios) y avisa al administrador de la plataforma. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  try {
    const c = await solicitudConClave(id, body.data.clave)
    const r = await radicar(c)
    return NextResponse.json({ ok: true, code: r.code, message: `Solicitud ${r.code} radicada. Le avisaremos por correo cuando el administrador la revise.` })
  } catch (e) {
    if (e instanceof RegistroError) return NextResponse.json({ error: e.message }, { status: e.status })
    return serverError('Error radicando la solicitud', e)
  }
}
