import Link from 'next/link'
import { ExternalLink } from 'lucide-react'
import { prisma } from '@/lib/db'
import { formatDateTime } from '@/lib/format'
import { ESTADOS_AUTORIZACION, POLITICA_VERSION, PROPOSITOS, estadoVigente, type EstadoConsentimiento, type Proposito } from '@/lib/privacidad-rules'
import { DataTable, LoadError, Pill, type PillTone } from '@/components/admin/module-ui'

const TONE: Record<EstadoConsentimiento, PillTone> = { OTORGADA: 'turquoise', NEGADA: 'muted', REVOCADA: 'red' }
const maskIp = (ip: string | null) => (ip ? ip.replace(/(\d+)\.(\d+)$/, '*.*').replace(/:[0-9a-f]*:[0-9a-f]*$/i, ':*:*') : '—')

/**
 * CRM → Autorizaciones de datos: prueba de cada autorización (Decreto 1377 de 2013, art. 8) con fecha, finalidad,
 * versión de la política, medio y soporte. Solo se agregan registros; el estado vigente es el último de cada finalidad.
 */
export async function AutorizacionesTab({ q }: { q?: string }) {
  const term = q?.trim().slice(0, 60)
  const filtro = term
    ? { customer: { OR: [{ code: { contains: term, mode: 'insensitive' as const } }, { name: { contains: term, mode: 'insensitive' as const } }, { email: { contains: term, mode: 'insensitive' as const } }] } }
    : {}
  let rows: Awaited<ReturnType<typeof load>> = []
  let all: { customerId: string; purpose: string; status: string; createdAt: Date }[] = []
  let total = 0
  let failed = false
  async function load() {
    return prisma.dataConsent.findMany({
      where: filtro,
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { customer: { select: { code: true, name: true } }, request: { select: { code: true } } },
    })
  }
  try {
    ;[rows, all, total] = await Promise.all([
      load(),
      prisma.dataConsent.findMany({ select: { customerId: true, purpose: true, status: true, createdAt: true } }),
      prisma.customer.count({ where: { deletedAt: null } }),
    ])
  } catch (e) {
    console.error('No se pudo cargar el registro de autorizaciones', e)
    failed = true
  }

  // Estado vigente por cliente y finalidad → resumen.
  const porCliente = new Map<string, typeof all>()
  for (const r of all) porCliente.set(r.customerId, [...(porCliente.get(r.customerId) ?? []), r])
  const resumen = (Object.keys(PROPOSITOS) as Proposito[]).map((p) => {
    const cuenta = { OTORGADA: 0, NEGADA: 0, REVOCADA: 0 }
    for (const regs of porCliente.values()) {
      const v = estadoVigente(regs)[p]
      if (v) cuenta[v]++
    }
    return { p, ...cuenta, sin: Math.max(0, total - cuenta.OTORGADA - cuenta.NEGADA - cuenta.REVOCADA) }
  })

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        {resumen.map((r) => (
          <div key={r.p} className="surface-card space-y-2 p-4">
            <p className="text-sm font-semibold">{PROPOSITOS[r.p]}</p>
            <div className="flex flex-wrap gap-2 text-xs">
              <Pill tone="turquoise">{r.OTORGADA} otorgada(s)</Pill>
              <Pill tone="muted">{r.NEGADA} no otorgada(s)</Pill>
              <Pill tone="red">{r.REVOCADA} revocada(s)</Pill>
              <Pill tone="orange">{r.sin} sin registro</Pill>
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <p className="text-muted-foreground">
          Política vigente: versión {POLITICA_VERSION}. Los registros «Registro anterior» vienen de los datos que ya existían antes del historial.{' '}
          <Link href="/privacidad" target="_blank" className="inline-flex items-center gap-1 font-medium text-primary underline">Ver política <ExternalLink className="h-3 w-3" /></Link>
        </p>
        <form className="flex gap-2" action="/admin/clientes">
          <input type="hidden" name="vista" value="autorizaciones" />
          <input name="q" defaultValue={term} placeholder="Código, nombre o correo" className="h-9 w-56 rounded-md border border-input bg-background px-3 text-sm" />
          <button className="h-9 rounded-md border px-3 text-sm font-medium hover:bg-muted">Buscar</button>
        </form>
      </div>
      {failed ? (
        <LoadError what="el registro de autorizaciones" />
      ) : (
        <DataTable
          title={`Registro de autorizaciones (${rows.length}${rows.length === 200 ? '+' : ''})`}
          subtitle="Prueba de la autorización exigida por la Ley 1581. Para cambiar una autorización use E-mail marketing, el enlace de baja o una solicitud de titular en PQR."
          columns={['Fecha', 'Cliente', 'Finalidad', 'Estado', 'Medio y soporte', 'Política', 'Registró']}
          minWidth={960}
          empty={term ? 'No hay autorizaciones para esa búsqueda.' : 'Aún no hay autorizaciones registradas.'}
          rows={rows.map((r) => ({
            key: r.id,
            cells: [
              <span key="f" className="text-xs" suppressHydrationWarning>{formatDateTime(r.createdAt)}</span>,
              <span key="c" className="text-xs">{r.customer.code} · {r.customer.name}</span>,
              <span key="p" className="text-xs">{PROPOSITOS[r.purpose as Proposito] ?? r.purpose}</span>,
              <Pill key="s" tone={TONE[r.status as EstadoConsentimiento] ?? 'muted'}>{ESTADOS_AUTORIZACION[r.status as EstadoConsentimiento] ?? r.status}</Pill>,
              <div key="m" className="max-w-[200px] text-xs"><p>{r.channel}{r.request ? ` · ${r.request.code}` : ''}</p>{r.evidence && <p className="text-muted-foreground">{r.evidence}</p>}<p className="text-muted-foreground">IP {maskIp(r.ip)}</p></div>,
              <span key="v" className="font-mono text-xs">{r.policyVersion}</span>,
              <span key="u" className="text-xs">{r.recordedByName ?? '—'}</span>,
            ],
          }))}
        />
      )}
    </div>
  )
}
