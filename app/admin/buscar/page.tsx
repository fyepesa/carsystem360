import Link from 'next/link'
import type { Prisma } from '@prisma/client'
import { Search, Users, Package, FileText, SearchX } from 'lucide-react'
import { prisma } from '@/lib/db'
import { requireStaff } from '@/lib/authz'
import { hasPermission } from '@/lib/rbac'
import { formatCOP, formatDate } from '@/lib/format'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Búsqueda' }

const QUOTE_STATUS: Record<string, string> = {
  CONVERTIDA: 'Convertida',
  RECHAZADA: 'Rechazada',
  ACEPTADA: 'Aceptada',
  VENCIDA: 'Vencida',
  NUEVA: 'Nueva',
  ENVIADA: 'Enviada',
}

export default async function BuscarPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requireStaff(undefined, '/admin/buscar')
  const sp = await searchParams
  const q = (sp?.q ?? '').trim().slice(0, 80)

  const canCustomers = hasPermission(user.role, 'crm.view')
  const canProducts = hasPermission(user.role, 'catalog.view')
  const canQuotes = hasPermission(user.role, 'quotes.view')
  const ownOnlyCustomers = !hasPermission(user.role, 'crm.view_all')
  const ownOnlyQuotes = !hasPermission(user.role, 'quotes.view_all')
  const advisor = user.employeeCode ?? '__sin_codigo__'

  let customers: { id: string; code: string; name: string; city: string | null; type: string }[] = []
  let products: { id: string; sku: string; name: string; brand: string | null; price: Prisma.Decimal; stockOnHand: number }[] = []
  let quotes: { id: string; number: string; date: Date; status: string; total: Prisma.Decimal; customer: { name: string } | null }[] = []

  if (q.length >= 2) {
    const like = { contains: q, mode: 'insensitive' as const }
    const [c, p, qu] = await Promise.all([
      canCustomers
        ? prisma.customer.findMany({
            where: {
              deletedAt: null,
              OR: [{ name: like }, { code: like }, { phone: like }],
              ...(ownOnlyCustomers ? { quotations: { some: { advisorCode: advisor } } } : {}),
            },
            select: { id: true, code: true, name: true, city: true, type: true },
            take: 10,
            orderBy: { code: 'asc' },
          })
        : Promise.resolve([]),
      canProducts
        ? prisma.product.findMany({
            where: { deletedAt: null, OR: [{ sku: like }, { name: like }, { brand: like }] },
            select: { id: true, sku: true, name: true, brand: true, price: true, stockOnHand: true },
            take: 10,
            orderBy: { sku: 'asc' },
          })
        : Promise.resolve([]),
      canQuotes
        ? prisma.quotation.findMany({
            where: {
              OR: [{ number: like }, { customer: { name: like } }],
              ...(ownOnlyQuotes ? { advisorCode: advisor } : {}),
            },
            select: { id: true, number: true, date: true, status: true, total: true, customer: { select: { name: true } } },
            take: 10,
            orderBy: { date: 'desc' },
          })
        : Promise.resolve([]),
    ])
    customers = c
    products = p
    quotes = qu
  }

  const total = (customers?.length ?? 0) + (products?.length ?? 0) + (quotes?.length ?? 0)

  return (
    <div className="space-y-6">
      <header>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Search className="h-6 w-6 text-electric" /> Búsqueda global
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Encuentre clientes, productos y cotizaciones por nombre, código, SKU o número.
        </p>
        <form action="/admin/buscar" className="mt-4 flex max-w-xl gap-2">
          <input
            name="q"
            defaultValue={q}
            placeholder="Ej.: C004, pastillas, COT-0012…"
            aria-label="Término de búsqueda"
            className="h-10 flex-1 rounded-lg border border-input bg-card px-3 text-sm shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <button type="submit" className="h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm transition hover:opacity-90">
            Buscar
          </button>
        </form>
      </header>

      {q.length < 2 ? (
        <p className="surface-card p-6 text-sm text-muted-foreground">Escriba al menos 2 caracteres para buscar.</p>
      ) : total === 0 ? (
        <div className="surface-card flex flex-col items-center gap-2 p-10 text-center">
          <SearchX className="h-8 w-8 text-muted-foreground" />
          <p className="font-medium">Sin resultados para “{q}”</p>
          <p className="text-sm text-muted-foreground">Pruebe con otro término o revise la ortografía.</p>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          {canCustomers && (
            <section className="surface-card p-5">
              <h2 className="mb-3 flex items-center gap-2 font-semibold"><Users className="h-4 w-4 text-electric" /> Clientes ({customers.length})</h2>
              <ul className="space-y-2">
                {customers.map((c) => (
                  <li key={c.id} className="rounded-lg bg-muted/50 px-3 py-2 text-sm">
                    <p className="font-medium">{c.name}</p>
                    <p className="text-xs text-muted-foreground">{c.code} · {c.type === 'TALLER' ? 'Taller' : 'Particular'} · {c.city ?? 'Ciudad no registrada'}</p>
                  </li>
                ))}
                {customers.length === 0 && <li className="text-sm text-muted-foreground">Sin coincidencias.</li>}
              </ul>
            </section>
          )}
          {canProducts && (
            <section className="surface-card p-5">
              <h2 className="mb-3 flex items-center gap-2 font-semibold"><Package className="h-4 w-4 text-turquoise" /> Productos ({products.length})</h2>
              <ul className="space-y-2">
                {products.map((p) => (
                  <li key={p.id} className="rounded-lg bg-muted/50 px-3 py-2 text-sm">
                    <p className="font-medium">{p.name}</p>
                    <p className="text-xs text-muted-foreground">{p.sku} · {p.brand ?? 'Sin marca'} · {formatCOP(Number(p.price))} · Stock sistema {p.stockOnHand}</p>
                  </li>
                ))}
                {products.length === 0 && <li className="text-sm text-muted-foreground">Sin coincidencias.</li>}
              </ul>
            </section>
          )}
          {canQuotes && (
            <section className="surface-card p-5">
              <h2 className="mb-3 flex items-center gap-2 font-semibold"><FileText className="h-4 w-4 text-orange" /> Cotizaciones ({quotes.length})</h2>
              <ul className="space-y-2">
                {quotes.map((x) => (
                  <li key={x.id} className="rounded-lg bg-muted/50 px-3 py-2 text-sm">
                    <p className="font-medium">{x.number} · {QUOTE_STATUS[x.status] ?? x.status}</p>
                    <p className="text-xs text-muted-foreground">{x.customer?.name ?? 'Sin cliente'} · {formatDate(x.date)} · {formatCOP(Number(x.total))}</p>
                  </li>
                ))}
                {quotes.length === 0 && <li className="text-sm text-muted-foreground">Sin coincidencias.</li>}
              </ul>
            </section>
          )}
        </div>
      )}

      <Link href="/admin/dashboard" className="inline-flex rounded-lg bg-muted px-4 py-2 text-sm font-medium transition hover:bg-muted/70">
        Volver al dashboard
      </Link>
    </div>
  )
}
