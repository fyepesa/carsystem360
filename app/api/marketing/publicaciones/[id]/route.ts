import { NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'
import { postEditSchema, totalInteractions } from '@/lib/marketing-forms'
import { colombiaDayRange, colombiaToday } from '@/lib/logistics'

export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

/** Edita una publicación o registra sus resultados (marketing.manage). Las interacciones se suman solas. */
export async function PATCH(req: Request, { params }: Ctx) {
  const g = await apiGuard('marketing.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, postEditSchema)
  if (!body.ok) return body.response
  const { date, ...d } = body.data
  try {
    const p = await prisma.publication.findUnique({ where: { id }, select: { code: true, date: true, likes: true, comments: true, shares: true, saves: true } })
    if (!p) return badRequest('La publicación no existe.', 404)
    if (d.campaignId && !(await prisma.campaign.count({ where: { id: d.campaignId } }))) return badRequest('La campaña no existe.')
    const results = [d.reach, d.likes, d.comments, d.shares, d.saves, d.linkClicks, d.directMessages]
    if (results.some((r) => typeof r === 'number') && (date ?? p.date) >= colombiaDayRange(colombiaToday()).to) return badRequest('Los resultados se registran después de publicar.')
    const touched = [d.likes, d.comments, d.shares, d.saves].some((v) => v !== undefined)
    await prisma.publication.update({ where: { id }, data: { ...d, ...(date ? { date } : {}), ...(touched ? { interactions: totalInteractions({ ...p, ...d }) } : {}) } })
    await audit(g.user, 'EDITAR_PUBLICACION', 'Publication', id, JSON.parse(JSON.stringify({ codigo: p.code, cambios: body.data })))
    return NextResponse.json({ message: `Publicación ${p.code} actualizada.` })
  } catch (e) {
    return serverError('Error editando publicación', e)
  }
}

/** Quita del calendario una publicación que aún no sale. Las pasadas se conservan porque son historia de la campaña. */
export async function DELETE(_req: Request, { params }: Ctx) {
  const g = await apiGuard('marketing.manage')
  if (!g.ok) return g.response
  const { id } = await params
  try {
    const p = await prisma.publication.findUnique({ where: { id }, select: { code: true, topic: true, network: true, text: true, date: true } })
    if (!p) return badRequest('La publicación no existe.', 404)
    const r = await prisma.publication.deleteMany({ where: { id, date: { gte: colombiaDayRange(colombiaToday()).from }, reach: null } })
    if (!r.count) return badRequest('Solo se quitan publicaciones que aún no han salido.', 409)
    await audit(g.user, 'QUITAR_PUBLICACION', 'Publication', id, JSON.parse(JSON.stringify(p)))
    return NextResponse.json({ message: `Publicación ${p.code} retirada del calendario.` })
  } catch (e) {
    return serverError('Error quitando publicación', e)
  }
}
