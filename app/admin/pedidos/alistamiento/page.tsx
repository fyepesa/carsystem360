import type { Metadata } from 'next'
import Link from 'next/link'
import { requireStaff } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { ORDER_FILTERS } from '@/lib/filtros'
import { formatDate, formatDateTime } from '@/lib/format'
import { orderScope } from '@/lib/scope'
import { PrintButton } from '@/components/admin/print-button'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Lista de alistamiento' }

const MAX = 50

/** Lista para imprimir: productos de cada pedido por despachar, en orden de ubicación y sin precios (orders.prepare). */
export default async function AlistamientoPage() {
  const user = await requireStaff('orders.prepare', '/admin/pedidos/alistamiento')
  const where = { AND: [orderScope(user), ORDER_FILTERS.por_despachar.where] }
  const [total, orders] = await Promise.all([
    prisma.order.count({ where }),
    prisma.order.findMany({
      where, orderBy: { date: 'asc' }, take: MAX,
      select: {
        id: true, number: true, date: true, notes: true, deliveryAddress: true, customer: { select: { name: true } }, warehouse: { select: { name: true } },
        items: { select: { id: true, description: true, quantity: true, product: { select: { sku: true, location: { select: { code: true } } } } } },
      },
    }),
  ])

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 print:max-w-none print:p-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Lista de alistamiento</h1>
          <p className="text-sm text-muted-foreground">{total} pedido(s) por despachar · {formatDateTime(new Date())}{total > MAX ? ` · se muestran los ${MAX} más antiguos` : ''}</p>
        </div>
        <div className="flex items-center gap-3 print:hidden">
          <Link href="/admin/pedidos?filtro=por_despachar" className="text-sm font-medium text-electric hover:underline">Volver a pedidos</Link>
          {orders.length > 0 && <PrintButton />}
        </div>
      </div>
      {orders.length === 0 && <p className="surface-card p-6 text-sm text-muted-foreground">No hay pedidos por despachar.</p>}
      {orders.map((o) => {
        const items = [...o.items].sort((a, b) => (a.product.location?.code ?? '~').localeCompare(b.product.location?.code ?? '~', 'es', { numeric: true }) || a.product.sku.localeCompare(b.product.sku))
        return (
          <section key={o.id} className="surface-card break-inside-avoid p-5 print:rounded-none print:border print:shadow-none">
            <div className="flex flex-wrap justify-between gap-2">
              <h2 className="font-semibold">{o.number} · {o.customer?.name ?? 'Mostrador'}</h2>
              <p className="text-sm text-muted-foreground">{formatDate(o.date)}{o.warehouse ? ` · ${o.warehouse.name}` : ''}</p>
            </div>
            {o.deliveryAddress && <p className="text-sm">Entregar en: {o.deliveryAddress}</p>}
            {o.notes && <p className="text-sm">Notas: {o.notes}</p>}
            <table className="mt-3 w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground"><tr><th className="w-10 py-1">Listo</th><th className="py-1">Ubicación</th><th className="py-1">SKU</th><th className="py-1">Producto</th><th className="py-1 text-right">Cantidad</th></tr></thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.id} className="border-t">
                    <td className="py-2"><span className="block h-4 w-4 rounded border border-foreground/60" /></td>
                    <td className="py-2 font-medium">{i.product.location?.code ?? 'Sin ubicación'}</td>
                    <td className="whitespace-nowrap py-2 pr-3 font-mono text-xs">{i.product.sku}</td>
                    <td className="py-2">{i.description}</td>
                    <td className="py-2 text-right font-semibold">{i.quantity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-4 hidden text-xs print:block">Alistado por: ______________________ &nbsp; Revisado por: ______________________</p>
          </section>
        )
      })}
    </div>
  )
}
