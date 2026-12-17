import { NextResponse } from 'next/server'
import { apiPlatformGuard } from '@/lib/authz'
import { basePrisma } from '@/lib/plataforma/tenancy'

export const dynamic = 'force-dynamic'

/** Descarga un documento de una solicitud (solo el administrador de la plataforma). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; docId: string }> }) {
  const g = await apiPlatformGuard()
  if (!g.ok) return g.response
  const { id, docId } = await params
  const doc = await basePrisma.companyDocument.findFirst({ where: { id: docId, companyId: id } })
  if (!doc) return NextResponse.json({ error: 'Documento no encontrado.' }, { status: 404 })
  await basePrisma.companyEvent.create({ data: { companyId: id, action: 'VER_DOCUMENTO', userId: g.user.id, userName: g.user.name, details: { documento: doc.kind } } })
  return new NextResponse(new Uint8Array(doc.content), {
    headers: {
      'Content-Type': doc.mimeType,
      'Content-Length': String(doc.size),
      // inline para ver el PDF en el navegador; nosniff + CSP sandbox evitan que el archivo ejecute nada.
      'Content-Disposition': `inline; filename="${doc.fileName.replace(/"/g, '')}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': 'sandbox',
    },
  })
}
