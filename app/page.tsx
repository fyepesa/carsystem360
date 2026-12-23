import Image from 'next/image'
import Link from 'next/link'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { JsonLd } from '@/components/sitio/json-ld'
import { Invitacion, SiteShell } from '@/components/sitio/site-shell'
import { getUserState } from '@/lib/authz'
import { TENANT_HEADER } from '@/lib/plataforma/tenancy'
import { homeFor } from '@/lib/rbac'
import { homeJsonLd, pageMetadata } from '@/lib/seo'
import { GUIAS, HOME, SOLUCIONES } from '@/lib/sitio'

export const dynamic = 'force-dynamic'
export const metadata = pageMetadata({ ...HOME, path: '/' })

/** Con sesión, envía a cada persona a su espacio. Sin sesión, presenta la plataforma (página principal para Google). */
export default async function Home() {
  const state = await getUserState()
  if (state.status === 'ok') redirect(homeFor(state.user.role))
  if (state.status === 'inactive') redirect('/login?motivo=inactivo')
  // Visitante de la tienda de una empresa (/e/<slug>): su inicio es el catálogo de esa empresa.
  if ((await headers()).get(TENANT_HEADER)) redirect('/catalogo')

  return (
    <SiteShell>
      <JsonLd data={homeJsonLd(HOME.description)} />
      <section className="brand-gradient text-white">
        <div className="mx-auto max-w-[1200px] px-4 pb-24 pt-14 sm:pt-20">
          <h1 className="max-w-3xl text-balance text-4xl font-bold leading-tight tracking-tight sm:text-5xl">Software de inventario y logística para almacenes en Colombia</h1>
          <p className="mt-5 max-w-2xl text-lg text-white/80">Sepa qué tiene en cada bodega, cotice con existencias reales y lleve la venta hasta la entrega, la cartera y la contabilidad sin cambiar de programa.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/registro-empresa" className="rounded-lg bg-white px-5 py-3 font-semibold text-navy transition hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-navy">Registrar mi empresa</Link>
            <Link href="/catalogo" className="rounded-lg border border-white/30 px-5 py-3 font-semibold transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">Ver un catálogo de ejemplo</Link>
          </div>
        </div>
      </section>
      <div className="mx-auto -mt-14 max-w-5xl px-4">
        <Image src="/sitio/inventario.webp" alt="Inventario por bodega en CarSystem360, con datos de ejemplo de un almacén de repuestos" width={1440} height={900} priority className="h-auto w-full rounded-xl border shadow-elevated" />
      </div>

      <section id="soluciones" className="mx-auto max-w-[1200px] scroll-mt-20 px-4 py-16">
        <h2 className="max-w-2xl text-3xl font-bold tracking-tight">De la bodega al cliente, todo conectado</h2>
        <p className="mt-3 max-w-2xl text-muted-foreground">Un cambio en la bodega se ve en la cotización, y una venta se ve en las cuentas. Nadie digita dos veces.</p>
        <ul className="mt-10 grid gap-x-10 gap-y-8 md:grid-cols-2">
          {SOLUCIONES.map((s) => (
            <li key={s.slug} className="border-t pt-5">
              <h3 className="text-xl font-semibold tracking-tight"><Link href={`/software/${s.slug}`} className="underline-offset-4 hover:underline">{s.nombre}</Link></h3>
              <p className="mt-2 text-muted-foreground">{s.description}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="border-y bg-card">
        <div className="mx-auto grid max-w-[1200px] gap-10 px-4 py-16 md:grid-cols-[1fr_1.4fr]">
          <h2 className="text-3xl font-bold tracking-tight">Para empresas que guardan, venden y entregan su propia mercancía</h2>
          <dl className="space-y-6">
            <div><dt className="font-semibold">Para el almacén que vende a crédito</dt><dd className="mt-1 text-muted-foreground">Cupo y plazo por cliente, descuentos con margen mínimo y cartera a la vista.</dd></div>
            <div><dt className="font-semibold">Para el distribuidor con varias bodegas</dt><dd className="mt-1 text-muted-foreground">Existencias por sede, traslados, alistamiento y rutas de entrega en el mapa.</dd></div>
            <div><dt className="font-semibold">Para quien vende por internet</dt><dd className="mt-1 text-muted-foreground">Pedidos de Shopify o WooCommerce sobre el mismo inventario del mostrador.</dd></div>
            <div><dt className="font-semibold">Para el almacén de repuestos</dt><dd className="mt-1 text-muted-foreground">Compatibilidad por marca, línea y año, y un catálogo en línea que cotiza por correo.</dd></div>
            <div><dt className="font-semibold">Con los datos de cada empresa separados</dt><dd className="mt-1 text-muted-foreground">Cada empresa trabaja en su propio espacio, con permisos por rol y registro de cambios.</dd></div>
          </dl>
        </div>
      </section>

      <section className="mx-auto max-w-[1200px] px-4 py-16">
        <h2 className="text-3xl font-bold tracking-tight">Guías para administrar mejor su almacén</h2>
        <ul className="mt-8 grid gap-8 md:grid-cols-2">
          {GUIAS.map((g) => (
            <li key={g.slug}>
              <h3 className="font-semibold"><Link href={`/guias/${g.slug}`} className="underline-offset-4 hover:underline">{g.h1}</Link></h3>
              <p className="mt-2 text-sm text-muted-foreground">{g.description}</p>
            </li>
          ))}
        </ul>
      </section>
      <Invitacion />
    </SiteShell>
  )
}
