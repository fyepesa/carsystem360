import { NextResponse } from 'next/server'
import { serverError } from '@/lib/api'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { basePrisma } from '@/lib/plataforma/tenancy'
import { DOCUMENT_KINDS, documentRequirements } from '@/lib/plataforma/registro-rules'
import { RegistroError, solicitudConClave } from '@/lib/plataforma/registro'

export const dynamic = 'force-dynamic'

/** Estado de la solicitud para continuar la carga de documentos (con la clave temporal). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!rateLimit(`registro-estado:${clientIp(req)}`, 30, 60_000).ok) return NextResponse.json({ error: 'Demasiadas consultas.' }, { status: 429 })
  const { id } = await params
  const clave = new URL(req.url).searchParams.get('clave') ?? ''
  try {
    const c = await solicitudConClave(id, clave)
    const docs = await basePrisma.companyDocument.findMany({ where: { companyId: id }, select: { kind: true, fileName: true, status: true, note: true } })
    return NextResponse.json({
      code: c.code,
      empresa: c.tradeName || c.legalName,
      estado: c.status,
      motivo: c.statusReason,
      documentos: documentRequirements(c.kind, c.personType).map((d) => ({ ...d, label: DOCUMENT_KINDS[d.kind], subido: docs.find((x) => x.kind === d.kind) ?? null })),
    })
  } catch (e) {
    if (e instanceof RegistroError) return NextResponse.json({ error: e.message }, { status: e.status })
    return serverError('Error consultando la solicitud', e)
  }
}
