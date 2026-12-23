import type { CurrentUser } from '@/lib/authz'
import { pendingDifferences, pendingDiscounts } from '@/lib/aprobaciones'
import { formatCOP, formatDate, formatInt } from '@/lib/format'
import { can } from '@/lib/rbac'
import { DetailDialog } from '@/components/admin/detail-dialog'
import { DataTable, LoadError, Pill } from '@/components/admin/module-ui'
import { ResolveDifference, ResolveDiscount } from '@/components/admin/resolve-dialogs'

const pct = (n: number) => `${n.toLocaleString('es-CO', { maximumFractionDigits: 2 })} %`

/** Decisiones pendientes, con lo necesario para resolverlas sin abrir otro módulo. */
export async function ApprovalsTab({ user }: { user: CurrentUser }) {
  const seeDiscounts = can(user, 'quotes.approve_discount')
  const seeDifferences = can(user, 'inventory.adjust_approve')
  let discounts: Awaited<ReturnType<typeof pendingDiscounts>>
  let differences: Awaited<ReturnType<typeof pendingDifferences>>
  try {
    ;[discounts, differences] = await Promise.all([seeDiscounts ? pendingDiscounts(user) : [], seeDifferences ? pendingDifferences() : []])
  } catch (e) {
    console.error('No se pudieron cargar las aprobaciones', e)
    return <LoadError what="las aprobaciones" />
  }
  const net = differences.reduce((s, l) => s + (l.value ?? 0), 0)
  return (
    <div className="space-y-6">
      {seeDiscounts && (
        <DataTable
          title={`Descuentos solicitados (${discounts.length})`}
          subtitle="Primero las cotizaciones que vencen antes. El máximo es el descuento que respeta el margen mínimo en todas las líneas."
          columns={['Cotización', 'Solicitud', 'Total', 'Con descuento', 'Máximo', 'Acciones']}
          minWidth={960}
          empty="No hay descuentos por resolver."
          rows={discounts.map((d) => ({
            key: d.id,
            cells: [
              <div key="q" className="text-xs"><p className="font-mono font-semibold">{d.number}</p><p>{d.customer}</p><p className="text-muted-foreground">Vence {formatDate(d.validUntil)}</p></div>,
              <div key="r" className="max-w-xs text-xs"><Pill tone="orange">{`Pide ${pct(d.asked)}`}</Pill><p className="mt-1">{d.reason ?? 'Sin motivo'}</p><p className="text-muted-foreground">{d.requester} · {formatDate(d.askedAt)}</p></div>,
              <span key="t" className="whitespace-nowrap text-xs">{formatCOP(d.total)}</span>,
              <span key="a" className="whitespace-nowrap text-xs font-semibold">{formatCOP(d.totalAfter)}</span>,
              <Pill key="m" tone={d.asked > d.max ? 'red' : 'turquoise'}>{pct(d.max)}</Pill>,
              <div key="x" className="flex flex-wrap gap-2">
                <DetailDialog title={`Cotización ${d.number}`} endpoint={`/api/cotizaciones/${d.id}`} />
                <ResolveDiscount id={d.id} number={d.number} asked={d.asked} requester={d.requester} reason={d.reason} />
              </div>,
            ],
          }))}
        />
      )}
      {seeDifferences && (
        <DataTable
          title={`Diferencias de inventario (${differences.length})`}
          subtitle={`Efecto de autorizar todos los ajustes, a costo promedio: ${formatCOP(net)}. Autorizar cambia el stock; justificar cierra la diferencia sin tocarlo.`}
          columns={['Producto', 'Bodega', 'Sistema / físico', 'Diferencia', 'Valor', 'Investigación', 'Acciones']}
          minWidth={860}
          empty="No hay diferencias por autorizar."
          rows={differences.map((l) => ({
            key: l.id,
            cells: [
              <div key="p" className="text-xs"><p className="font-mono font-semibold">{l.product.sku}</p><p>{l.product.name}</p><p className="text-muted-foreground">{l.count.code} · {formatDate(l.count.countDate)}</p></div>,
              <span key="b" className="text-xs">{l.warehouse}</span>,
              <span key="s" className="text-xs">{formatInt(l.systemQty)} / {formatInt(l.physicalQty)}</span>,
              <span key="d" className={`font-semibold ${l.difference < 0 ? 'text-destructive' : 'text-turquoise'}`}>{l.difference > 0 ? '+' : ''}{formatInt(l.difference)}</span>,
              <span key="v" className="whitespace-nowrap text-xs">{l.value === null ? 'Sin costo' : formatCOP(l.value)}</span>,
              l.status === 'EN_INVESTIGACION' ? <p key="n" className="max-w-xs whitespace-pre-line text-xs">{l.resolutionNote ?? '—'}</p> : <Pill key="n" tone="orange">Bodega no ha investigado</Pill>,
              <ResolveDifference key="x" id={l.id} sku={l.product.sku} difference={l.difference} warehouse={l.warehouse} value={l.value} />,
            ],
          }))}
        />
      )}
    </div>
  )
}
