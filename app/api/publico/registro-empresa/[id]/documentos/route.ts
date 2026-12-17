import { NextResponse } from 'next/server'
import { serverError } from '@/lib/api'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { MAX_FILE_BYTES } from '@/lib/plataforma/registro-rules'
import { RegistroError, solicitudConClave, subirDocumento } from '@/lib/plataforma/registro'

export const dynamic = 'force-dynamic'

/** Paso 2: sube UN documento (multipart: clave, tipo, archivo). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!rateLimit(`registro-doc:${clientIp(req)}`, 30, 60 * 60_000).ok) return NextResponse.json({ error: 'Demasiados archivos desde esta conexión.' }, { status: 429 })
  const len = Number(req.headers.get('content-length') ?? 0)
  if (len > MAX_FILE_BYTES + 64 * 1024) return NextResponse.json({ error: 'El archivo supera 4 MB.' }, { status: 413 })
  const { id } = await params
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return NextResponse.json({ error: 'Envíe el archivo como formulario.' }, { status: 400 })
  }
  const clave = String(form.get('clave') ?? '')
  const tipo = String(form.get('tipo') ?? '')
  const archivo = form.get('archivo')
  if (!(archivo instanceof File)) return NextResponse.json({ error: 'Adjunte el archivo.' }, { status: 400 })
  try {
    const c = await solicitudConClave(id, clave)
    if (archivo.size > MAX_FILE_BYTES) throw new RegistroError('El archivo supera 4 MB. Comprímalo o escanéelo en menor resolución.', 413)
    const bytes = new Uint8Array(await archivo.arrayBuffer())
    const doc = await subirDocumento(c, tipo, archivo.name, bytes)
    return NextResponse.json({ ok: true, ...doc }, { status: 201 })
  } catch (e) {
    if (e instanceof RegistroError) return NextResponse.json({ error: e.message }, { status: e.status })
    return serverError('Error subiendo documento de registro', e)
  }
}
