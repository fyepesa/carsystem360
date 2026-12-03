import type { Prisma } from '@prisma/client'
import type { CurrentUser } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { isAdvisorScoped } from '@/lib/scope'
import { tagValue } from '@/lib/ai-inbox-rules'
import { LoadError } from '@/components/admin/module-ui'
import { InboxCard, type InboxItem } from '@/components/admin/inbox-card'

const RANK: Record<string, number> = { ALTA: 0, MEDIA: 1, BAJA: 2 }

/** Filtro de la bandeja: solicitudes abiertas sin existencias (el asesor ve las suyas y las sin asignar). */
export function inboxWhere(user: CurrentUser): Prisma.InteractionWhereInput {
  const code = user.employeeCode ?? '__sin_codigo__'
  return {
    status: 'ABIERTA', reason: 'Solicitud de cotización', productId: { not: null },
    ...(isAdvisorScoped(user) ? { OR: [{ advisorCode: code }, { advisorCode: null }] } : {}),
  }
}

/** Bandeja del asesor, como pestaña de Atención y Comunicaciones. */
export async function InboxTab({ user, canManage }: { user: CurrentUser; canManage: boolean }) {
  const where = inboxWhere(user)

  let items: InboxItem[] = []
  let failed = false
  try {
    const rows = await prisma.interaction.findMany({
      where, orderBy: { occurredAt: 'asc' }, take: 50,
      select: {
        id: true, code: true, occurredAt: true, channel: true, notes: true, tags: true,
        customer: { select: { name: true, type: true, email: true } },
        product: { select: { sku: true, name: true, stockOnHand: true, stockReserved: true } },
        advisor: { select: { label: true } },
      },
    })
    const events = rows.length
      ? await prisma.integrationEvent.findMany({
          where: { provider: 'ia', reference: { in: rows.map((r) => r.code) } },
          orderBy: { createdAt: 'desc' }, select: { reference: true, payload: true, createdAt: true },
        })
      : []
    const latest = new Map<string, (typeof events)[number]>()
    for (const e of events) if (e.reference && !latest.has(e.reference)) latest.set(e.reference, e)

    items = rows.map((r) => {
      const ev = latest.get(r.code)
      const p = (ev?.payload ?? null) as { urgencia?: string; justificacion?: string; borrador?: string; alertas?: string[]; proveedor?: string; modelo?: string } | null
      return {
        id: r.id, code: r.code, occurredAt: r.occurredAt.toISOString(), channel: r.channel, notes: r.notes,
        customer: r.customer?.name ?? 'Contacto', customerType: r.customer?.type ?? '—', hasEmail: Boolean(r.customer?.email),
        sku: r.product!.sku, product: r.product!.name, available: Math.max(0, r.product!.stockOnHand - r.product!.stockReserved),
        advisor: r.advisor?.label ?? null,
        urgencia: (p?.urgencia ?? tagValue(r.tags, 'urgencia')) as InboxItem['urgencia'],
        justificacion: p?.justificacion ?? null, borrador: p?.borrador ?? null, alertas: p?.alertas ?? [],
        proveedor: p?.proveedor ?? null, modelo: p?.modelo ?? null, analizadaEn: ev?.createdAt.toISOString() ?? null,
      }
    })
    items.sort((a, b) => (RANK[a.urgencia ?? ''] ?? 3) - (RANK[b.urgencia ?? ''] ?? 3) || a.occurredAt.localeCompare(b.occurredAt))
  } catch (e) {
    console.error('No se pudo cargar la bandeja', e)
    failed = true
  }

  const counts = { ALTA: 0, MEDIA: 0, BAJA: 0, sin: 0 }
  for (const i of items) counts[(i.urgencia ?? 'sin') as keyof typeof counts]++

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">Solicitudes sin existencias suficientes. La IA propone la urgencia y un borrador; usted revisa, edita y confirma antes de que salga al cliente. La IA nunca fija precios ni descuentos.</p>
      {failed ? (
        <LoadError what="la bandeja" />
      ) : (
        <>
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Urgencia alta', counts.ALTA, 'text-red-600'],
              ['Urgencia media', counts.MEDIA, 'text-orange-600'],
              ['Urgencia baja', counts.BAJA, 'text-emerald-600'],
              ['Sin analizar', counts.sin, 'text-muted-foreground'],
            ].map(([label, n, cls]) => (
              <div key={label as string} className="surface-card p-4">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className={`text-2xl font-bold ${cls}`}>{n}</p>
              </div>
            ))}
          </section>
          {items.length === 0 ? (
            <p className="surface-card p-6 text-sm text-muted-foreground">No hay solicitudes pendientes. Las que lleguen sin existencias aparecerán aquí.</p>
          ) : (
            <div className="space-y-4">
              {items.map((i) => (
                <InboxCard key={i.id} item={i} canManage={canManage} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}
