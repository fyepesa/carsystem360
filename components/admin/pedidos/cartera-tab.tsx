import { prisma } from '@/lib/db'
import { formatCOP, formatInt } from '@/lib/format'
import { OPEN_BALANCE_WHERE } from '@/lib/credito'
import { evaluateCredit, type OpenOrder } from '@/lib/credito-rules'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill } from '@/components/admin/module-ui'

/**
 * Cartera y crédito: saldo, mora y cupo disponible por cliente. Al vender, el sistema avisa si el cliente
 * supera su cupo o tiene pedidos vencidos; aquí gerencia define el cupo y el plazo (credit.manage).
 */
export async function CarteraTab({ canManage }: { canManage: boolean }) {
  let rows: {
    id: string; code: string; name: string; terms: string; limit: number | null; balance: number; overdue: number; overdueCount: number
    oldest: number; available: number | null; exceeds: boolean; creditDays: number | null; openCount: number
  }[] = []
  try {
    const orders = await prisma.order.findMany({
      where: { ...OPEN_BALANCE_WHERE, customerId: { not: null } },
      select: { customerId: true, number: true, date: true, total: true, paidAmount: true },
    })
    const byCustomer = new Map<string, OpenOrder[]>()
    for (const o of orders) {
      const list = byCustomer.get(o.customerId!) ?? []
      list.push({ number: o.number, date: o.date, total: Number(o.total), paid: Number(o.paidAmount) })
      byCustomer.set(o.customerId!, list)
    }
    const customers = await prisma.customer.findMany({
      where: { deletedAt: null, OR: [{ id: { in: [...byCustomer.keys()] } }, { creditLimit: { not: null } }, { creditDays: { gt: 0 } }] },
      select: { id: true, code: true, name: true, creditLimit: true, creditDays: true, paymentTerms: true },
      orderBy: { code: 'asc' },
    })
    rows = customers.map((c) => {
      const open = byCustomer.get(c.id) ?? []
      const s = evaluateCredit({ creditLimit: c.creditLimit === null ? null : Number(c.creditLimit), creditDays: c.creditDays, paymentTerms: c.paymentTerms, openOrders: open, newAmount: 0 })
      return {
        id: c.id, code: c.code, name: c.name, terms: s.termDays === 0 ? 'Contado' : `Crédito ${s.termDays} días`, limit: s.limit,
        balance: s.balance, overdue: s.overdueAmount, overdueCount: s.overdueCount, oldest: s.oldestOverdueDays, available: s.available,
        exceeds: s.limit !== null && s.balance > s.limit, creditDays: c.creditDays, openCount: open.filter((o) => o.total - o.paid > 0).length,
      }
    })
    rows.sort((a, b) => b.overdue - a.overdue || b.balance - a.balance || a.code.localeCompare(b.code))
  } catch (e) {
    console.error('No se pudo cargar la cartera', e)
    return <LoadError what="la cartera" />
  }

  const totalBalance = rows.reduce((s, r) => s + r.balance, 0)
  const totalOverdue = rows.reduce((s, r) => s + r.overdue, 0)
  const atRisk = rows.filter((r) => r.overdueCount > 0 || r.exceeds).length

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="surface-card p-4"><p className="text-xs text-muted-foreground">Saldo por cobrar</p><p className="text-lg font-semibold">{formatCOP(totalBalance)}</p></div>
        <div className="surface-card p-4"><p className="text-xs text-muted-foreground">Cartera vencida</p><p className={`text-lg font-semibold ${totalOverdue > 0 ? 'text-destructive' : ''}`}>{formatCOP(totalOverdue)}</p></div>
        <div className="surface-card p-4"><p className="text-xs text-muted-foreground">Clientes con aviso al vender</p><p className="text-lg font-semibold">{formatInt(atRisk)}</p></div>
      </div>
      <p className="text-sm text-muted-foreground">
        Saldo = pedidos del sistema no pagados (sin históricos, cancelados ni devueltos). Un pedido vence al cumplirse el plazo del cliente desde su fecha.
        Al crear un pedido o convertir una cotización, si el cliente supera su cupo o tiene pedidos vencidos, el sistema pide confirmar y deja la venta en auditoría.
      </p>
      <DataTable
        title={`Clientes con saldo o crédito (${rows.length})`}
        subtitle="Primero los de mayor mora."
        columns={['Cliente', 'Condición', 'Cupo', 'Saldo', 'Vencido', 'Disponible', 'Estado', ...(canManage ? ['Acciones'] : [])]}
        minWidth={canManage ? 1040 : 940}
        empty="Ningún cliente tiene saldo pendiente ni crédito definido."
        rows={rows.map((r) => ({
          key: r.id,
          cells: [
            <div key="n"><p className="font-mono text-xs font-semibold">{r.code}</p><p className="text-xs">{r.name}</p></div>,
            <span key="t" className="text-xs">{r.terms}</span>,
            <span key="l" className="whitespace-nowrap text-xs">{r.limit !== null ? formatCOP(r.limit) : 'Sin cupo'}</span>,
            <div key="b" className="text-xs"><span className="font-semibold">{formatCOP(r.balance)}</span>{r.openCount > 0 && <p className="text-muted-foreground">{r.openCount} pedido(s)</p>}</div>,
            <div key="o" className="text-xs">{r.overdue > 0 ? <><span className="font-semibold text-destructive">{formatCOP(r.overdue)}</span><p className="text-muted-foreground">{r.overdueCount} pedido(s), {r.oldest} día(s) de mora</p></> : 'Al día'}</div>,
            <span key="a" className="whitespace-nowrap text-xs">{r.available !== null ? formatCOP(r.available) : 'No aplica'}</span>,
            <Pill key="s" tone={r.overdueCount > 0 ? 'red' : r.exceeds ? 'orange' : 'turquoise'}>{r.overdueCount > 0 ? 'En mora' : r.exceeds ? 'Sobre cupo' : 'Al día'}</Pill>,
            ...(canManage
              ? [
                  <ActionDialog key="x" label="Crédito" title={`Crédito de ${r.code} · ${r.name}`} description="Cupo vacío = sin límite (solo se vigila la mora). Plazo 0 = contado." endpoint={`/api/crm/clientes/${r.id}/credito`} method="PATCH" icon="check" variant="outline" size="sm" submitLabel="Guardar"
                    fields={[
                      { name: 'creditLimit', label: 'Cupo (COP)', type: 'number', min: 0, defaultValue: r.limit !== null ? String(r.limit) : '' },
                      { name: 'creditDays', label: 'Plazo (días)', type: 'number', min: 0, required: true, defaultValue: String(r.creditDays ?? (r.terms === 'Contado' ? 0 : Number(r.terms.replace(/\D/g, '')) || 0)) },
                    ]} />,
                ]
              : []),
          ],
        }))}
      />
    </div>
  )
}
