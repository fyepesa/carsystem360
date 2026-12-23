import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'
import { createWithSerial } from '@/lib/consecutivos'
import { postSchema } from '@/lib/marketing-forms'

export const dynamic = 'force-dynamic'

/** Programa una publicación en el calendario (marketing.manage). No la publica en la red: es la planeación del equipo. */
export async function POST(req: Request) {
  const g = await apiGuard('marketing.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, postSchema)
  if (!body.ok) return body.response
  const d = body.data
  try {
    if (d.campaignId && !(await prisma.campaign.count({ where: { id: d.campaignId } }))) return badRequest('La campaña no existe.')
    const p = await createWithSerial('publicacion', (code, tx) =>
      tx.publication.create({
        data: { code, date: d.date as Date, network: d.network, format: d.format, topic: d.topic, text: d.text, campaignId: d.campaignId ?? null, paid: d.paid ?? false, sourceFile: 'crm' },
        select: { id: true, code: true },
      }),
    )
    await audit(g.user, 'CREAR_PUBLICACION', 'Publication', p.id, { codigo: p.code, red: d.network, tema: d.topic })
    return NextResponse.json({ message: `Publicación ${p.code} agregada al calendario.` }, { status: 201 })
  } catch (e) {
    return serverError('Error creando publicación', e)
  }
}
