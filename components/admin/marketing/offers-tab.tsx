import { prisma } from '@/lib/db'
import { launchOffer, segmentDiscounts } from '@/lib/marketing'
import { autoDiscount, offerActive } from '@/lib/marketing-rules'
import { maxDiscountPct } from '@/lib/price-rules'
import { minMarginPct } from '@/lib/settings'
import { formatCOP } from '@/lib/format'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill } from '@/components/admin/module-ui'

/** Regla de precio por segmento y oferta de inauguración. Las cambian gerencia y administración (pricing.promotions). */
export async function OffersTab({ canEdit }: { canEdit: boolean }) {
  let data
  try {
    const [seg, offer, margin, products] = await Promise.all([
      segmentDiscounts(), launchOffer(), minMarginPct(),
      prisma.product.findMany({ where: { deletedAt: null, active: true, published: true }, orderBy: { sku: 'asc' }, select: { sku: true, name: true, price: true, cost: true } }),
    ])
    data = { seg, offer, margin, products }
  } catch (e) {
    console.error('No se pudo cargar la configuración de precios', e)
    return <LoadError what="los precios y la oferta" />
  }
  const { seg, offer, margin, products } = data
  const now = new Date()
  const vigente = offerActive(offer, now)
  const offerPct = vigente ? offer!.descuentoPct : 0

  return (
    <div className="space-y-6">
      <section className="grid gap-4 md:grid-cols-3">
        <div className="surface-card space-y-2 p-5">
          <p className="text-xs text-muted-foreground">Descuento automático por segmento</p>
          <p className="text-sm">Talleres: <strong>{seg.TALLER} %</strong></p>
          <p className="text-sm">Particulares: <strong>{seg.PARTICULAR} %</strong></p>
          {canEdit && (
            <div className="flex flex-wrap gap-2 pt-1">
              {(['TALLER', 'PARTICULAR'] as const).map((s) => (
                <ActionDialog
                  key={s}
                  label={`Editar ${s === 'TALLER' ? 'talleres' : 'particulares'}`}
                  title={`Descuento automático para ${s === 'TALLER' ? 'talleres' : 'particulares'}`}
                  description={`Se suma a la oferta vigente en la cotización automática. Nunca baja del margen mínimo de ${margin} %: si una referencia no lo permite, se aplica su máximo y se le avisa al guardar.`}
                  endpoint="/api/marketing/configuracion"
                  method="PATCH"
                  size="sm"
                  variant="outline"
                  fixed={{ clave: `precios.descuento_segmento.${s}` }}
                  fields={[{ name: 'valor', label: 'Descuento (%)', type: 'number', min: 0, required: true, defaultValue: String(seg[s]), hint: 'Número entero de 0 a 30.' }]}
                />
              ))}
            </div>
          )}
        </div>
        <div className="surface-card space-y-2 p-5">
          <p className="text-xs text-muted-foreground">Oferta de inauguración</p>
          {offer ? (
            <>
              <p className="text-sm font-semibold">{offer.nombre} · {offer.codigo}</p>
              <p className="text-sm">{offer.descuentoPct} % del {offer.desde} al {offer.hasta} <span className="text-xs text-muted-foreground">(hora de Colombia)</span></p>
              <Pill tone={vigente ? 'turquoise' : 'muted'}>{vigente ? 'Vigente hoy' : 'Fuera de vigencia'}</Pill>
            </>
          ) : (
            <p className="text-sm">Sin oferta configurada.</p>
          )}
          {canEdit && (
            <div className="pt-1">
              <ActionDialog
                label="Editar oferta"
                title="Oferta de inauguración"
                description={`Se suma al descuento del segmento en las cotizaciones automáticas entre las dos fechas, ambas incluidas (desde las 00:00 del inicio hasta las 23:59 del final, hora de Colombia). Nunca baja del margen mínimo de ${margin} %.`}
                endpoint="/api/marketing/configuracion"
                method="PATCH"
                size="sm"
                variant="outline"
                fixed={{ clave: 'precios.oferta_lanzamiento' }}
                fields={[
                  { name: 'nombre', label: 'Nombre', required: true, defaultValue: offer?.nombre ?? 'Oferta de inauguración' },
                  { name: 'codigo', label: 'Código', required: true, defaultValue: offer?.codigo ?? 'LANZA-CS360' },
                  { name: 'descuentoPct', label: 'Descuento (%)', type: 'number', min: 0, required: true, defaultValue: String(offer?.descuentoPct ?? 5), hint: 'De 0 a 30. Con 0 la oferta queda desactivada.' },
                  { name: 'desde', label: 'Desde (inicio del día, hora de Colombia)', type: 'date', required: true, defaultValue: offer?.desde },
                  { name: 'hasta', label: 'Hasta (fin del día, hora de Colombia)', type: 'date', required: true, defaultValue: offer?.hasta },
                ]}
              />
            </div>
          )}
        </div>
        <div className="surface-card space-y-2 p-5">
          <p className="text-xs text-muted-foreground">Margen mínimo</p>
          <p className="text-2xl font-bold">{margin} %</p>
          <p className="text-xs text-muted-foreground">Ningún descuento puede dejar el precio neto por debajo de este margen sobre el costo. Se cambia en Configuración (solo gerencia).</p>
        </div>
      </section>

      <DataTable
        title="Precio que recibe hoy cada segmento"
        subtitle={`Precio de lista del catálogo − (segmento + oferta${vigente ? ` ${offerPct} %` : ''}), limitado por el margen mínimo de ${margin} %. Valores antes de IVA.`}
        columns={['Referencia', 'Lista', 'Taller', 'Particular', 'Límite por margen']}
        minWidth={820}
        rows={products.map((p) => {
          const cost = p.cost === null ? null : Number(p.cost)
          const list = Number(p.price)
          const t = autoDiscount({ listPrice: list, cost, minMarginPct: margin, segmentPct: seg.TALLER, offerPct })
          const pa = autoDiscount({ listPrice: list, cost, minMarginPct: margin, segmentPct: seg.PARTICULAR, offerPct })
          const cell = (d: typeof t) => (
            <span className="text-xs">{formatCOP(Math.round(list * (1 - d.pct / 100)))} <span className="text-muted-foreground">({d.pct} %)</span>{d.limitadoPorMargen && <span className="ml-1"><Pill tone="orange">limitado</Pill></span>}</span>
          )
          return {
            key: p.sku,
            cells: [
              <div key="s"><p className="font-mono text-xs font-semibold">{p.sku}</p><p className="text-xs">{p.name}</p></div>,
              <span key="l" className="text-xs">{formatCOP(list)}</span>,
              <span key="t">{cell(t)}</span>,
              <span key="p">{cell(pa)}</span>,
              <span key="m" className="text-xs text-muted-foreground">{cost === null ? 'Sin costo: sin descuento' : `Máximo ${maxDiscountPct(list, cost, margin).toLocaleString('es-CO')} %`}</span>,
            ],
          }
        })}
      />
    </div>
  )
}
