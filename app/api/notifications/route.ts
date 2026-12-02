import { NextResponse } from 'next/server'
import { apiGuard } from '@/lib/authz'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

/** Lista las notificaciones de la persona en sesión (nunca de otra). */
export async function GET() {
  const g = await apiGuard()
  if (!g.ok) return g.response
  try {
    const [items, unread] = await Promise.all([
      prisma.notification.findMany({
        where: { userId: g.user.id },
        orderBy: { createdAt: 'desc' },
        take: 30,
        select: { id: true, title: true, message: true, link: true, type: true, createdAt: true, readAt: true },
      }),
      prisma.notification.count({ where: { userId: g.user.id, readAt: null } }),
    ])
    return NextResponse.json({ items, unread })
  } catch (e) {
    console.error('Error al listar notificaciones', e)
    return NextResponse.json({ error: 'No se pudieron cargar las notificaciones.' }, { status: 500 })
  }
}

/** Marca como leídas: { ids: string[] } o { all: true }. */
export async function PATCH(req: Request) {
  const g = await apiGuard()
  if (!g.ok) return g.response
  let body: { ids?: unknown; all?: unknown } = {}
  try {
    body = (await req.json()) as { ids?: unknown; all?: unknown }
  } catch {
    return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 })
  }
  const ids = Array.isArray(body?.ids) ? body.ids.filter((x): x is string => typeof x === 'string').slice(0, 100) : []
  if (body?.all !== true && ids.length === 0) {
    return NextResponse.json({ error: 'Indique las notificaciones a marcar.' }, { status: 400 })
  }
  try {
    await prisma.notification.updateMany({
      where: { userId: g.user.id, readAt: null, ...(body?.all === true ? {} : { id: { in: ids } }) },
      data: { readAt: new Date() },
    })
    const unread = await prisma.notification.count({ where: { userId: g.user.id, readAt: null } })
    return NextResponse.json({ ok: true, unread })
  } catch (e) {
    console.error('Error al actualizar notificaciones', e)
    return NextResponse.json({ error: 'No se pudieron actualizar las notificaciones.' }, { status: 500 })
  }
}
