import { prisma } from '@/lib/db'
import { formatDateTime, formatInt } from '@/lib/format'
import { listWarehouses, warehouseOptions } from '@/lib/bodegas'
import { platformLabel } from '@/lib/canales/reglas'
import { webhookUrl } from '@/lib/canales/servicio'
import { ActionDialog, type ActionField } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill } from '@/components/admin/module-ui'
import { publicBase } from '@/lib/marketing'

const YES_NO = [{ value: 'si', label: 'Sí' }, { value: 'no', label: 'No' }]

/** Configuración › Canales de venta: conectar Shopify y WooCommerce y administrar cada tienda. */
export async function CanalesConfig({ canManage }: { canManage: boolean }) {
  return render(canManage).catch((e: unknown) => {
    console.error('No se pudieron cargar los canales', e)
    return <LoadError what="los canales de venta (¿se aplicó la migración 2026-12-17-canales-venta.sql?)" />
  })
}

async function render(canManage: boolean) {
  const base = await publicBase()
  const [channels, whs] = await Promise.all([
    prisma.salesChannel.findMany({
      orderBy: { createdAt: 'asc' },
      include: { warehouse: { select: { name: true } }, _count: { select: { products: true, orders: true } } },
    }),
    listWarehouses(),
  ])
  const errorCounts = await prisma.channelProductLink.groupBy({ by: ['channelId'], where: { syncError: { not: null } }, _count: { _all: true } })
  const errs = new Map(errorCounts.map((e) => [e.channelId, e._count._all]))
  const whOpts = [{ value: '', label: 'Bodega principal' }, ...warehouseOptions(whs)]
  const common: ActionField[] = [
    { name: 'name', label: 'Nombre del canal', required: true, placeholder: 'p. ej. Tienda web' },
    { name: 'warehouseId', label: 'Bodega que vende en la tienda', type: 'select', options: whOpts, hint: 'Su stock disponible se publica y reserva los pedidos.' },
    { name: 'stockBuffer', label: 'Colchón de stock', type: 'number', defaultValue: '0', hint: 'Unidades que no se publican, para evitar sobreventa.' },
    { name: 'syncPrices', label: 'Publicar precios desde CarSystem360', type: 'select', options: YES_NO, defaultValue: 'si' },
    { name: 'pricesIncludeTax', label: 'Precios de la tienda con IVA incluido', type: 'select', options: YES_NO, defaultValue: 'si' },
  ]
  const shopifyFields: ActionField[] = [
    ...common.slice(0, 1),
    { name: 'storeUrl', label: 'Dirección de administración', required: true, placeholder: 'https://mitienda.myshopify.com', full: true },
    { name: 'clientId', label: 'Client ID de la app', hint: 'App del Dev Dashboard instalada en la tienda.' },
    { name: 'clientSecret', label: 'Client secret de la app', type: 'password', hint: 'También firma los avisos.' },
    { name: 'accessToken', label: 'O token de acceso (app antigua)', type: 'password', hint: 'Solo si la app se creó en el admin antes de 2026 (shpat_…).' },
    { name: 'webhookSecret', label: 'Secreto de la app (si usa token)', type: 'password', hint: '«API secret key» de la app antigua.' },
    ...common.slice(1),
  ]
  const wooFields: ActionField[] = [
    ...common.slice(0, 1),
    { name: 'storeUrl', label: 'Dirección de la tienda', required: true, placeholder: 'https://mitienda.com', full: true },
    { name: 'consumerKey', label: 'Consumer key', type: 'password', required: true, hint: 'WooCommerce › Ajustes › Avanzado › API REST, permiso Lectura/Escritura.' },
    { name: 'consumerSecret', label: 'Consumer secret', type: 'password', required: true },
    ...common.slice(1),
  ]

  return (
    <div className="space-y-6">
      <section className="surface-card space-y-3 px-6 py-5 text-sm">
        <h2 className="text-base font-semibold">Cómo conectar una tienda</h2>
        <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
          <li><b>Shopify:</b> en el Dev Dashboard cree una app con los permisos <code>read_orders</code>, <code>read_products</code>, <code>write_products</code>, <code>read_inventory</code>, <code>write_inventory</code>, <code>read_locations</code> y <code>write_merchant_managed_fulfillment_orders</code>, instálela en la tienda y copie el Client ID y el Client secret. <b>WooCommerce:</b> cree una clave de la API REST con permiso de lectura y escritura.</li>
          <li>Conecte la tienda con el botón de su plataforma y use <b>Probar conexión</b>.</li>
          <li><b>Registrar avisos</b>: la tienda enviará cada pedido nuevo, pagado o cancelado a CarSystem360, firmado.</li>
          <li><b>Vincular productos</b>: se emparejan por SKU; el SKU de la tienda debe ser igual al del catálogo.</li>
          <li><b>Publicar stock y precios</b>. Después se actualizan solos tras cada pedido, despacho o cancelación, y cada hora.</li>
        </ol>
        <p className="text-xs text-muted-foreground">Las credenciales se guardan cifradas (AES-256-GCM) y solo se muestran sus últimos 4 caracteres. Los pedidos y sus errores se operan en Ventas y pedidos › Canales.</p>
        {canManage && (
          <div className="flex flex-wrap gap-2 pt-1">
            <ActionDialog label="Conectar Shopify" title="Conectar una tienda Shopify" endpoint="/api/canales" fixed={{ platform: 'SHOPIFY' }} fields={shopifyFields} submitLabel="Conectar" />
            <ActionDialog label="Conectar WooCommerce" title="Conectar una tienda WooCommerce" endpoint="/api/canales" fixed={{ platform: 'WOOCOMMERCE' }} fields={wooFields} submitLabel="Conectar" />
          </div>
        )}
      </section>

      <DataTable
        title={`Canales de venta (${channels.length})`}
        subtitle="Tiendas en línea conectadas. La dirección de avisos es la que se registra en la tienda."
        columns={['Canal', 'Tienda', 'Bodega y reglas', 'Productos', 'Última publicación', 'Acciones']}
        minWidth={1100}
        empty="Aún no hay tiendas conectadas."
        rows={channels.map((c) => {
          const n = errs.get(c.id) ?? 0
          return {
            key: c.id,
            cells: [
              <div key="c" className="space-y-1">
                <p className="font-semibold">{c.name}</p>
                <p className="font-mono text-xs text-muted-foreground">{c.code} · {platformLabel(c.platform)}</p>
                <Pill tone={c.status === 'ACTIVO' ? 'turquoise' : 'muted'}>{c.status === 'ACTIVO' ? 'Activo' : 'Inactivo'}</Pill>
              </div>,
              <div key="t" className="max-w-[260px] space-y-1 text-xs">
                <a href={c.storeUrl} target="_blank" rel="noreferrer" className="break-all text-accent hover:underline">{c.storeUrl}</a>
                <p className="text-muted-foreground">Credencial {c.credentialHint ?? 'sin guardar'}</p>
                <p className="break-all font-mono text-[11px] text-muted-foreground">{webhookUrl(c.id, base)}</p>
              </div>,
              <div key="b" className="text-xs">
                <p>{c.warehouse?.name ?? 'Bodega principal'}</p>
                <p className="text-muted-foreground">Colchón {formatInt(c.stockBuffer)} u. · precios {c.syncPrices ? 'desde CarSystem360' : 'en la tienda'} · {c.pricesIncludeTax ? 'con IVA' : 'sin IVA'}</p>
              </div>,
              <div key="p" className="text-xs">
                <p>{formatInt(c._count.products)} vinculados · {formatInt(c._count.orders)} pedidos</p>
                {n > 0 && <p className="text-red-600">{formatInt(n)} con error de publicación</p>}
              </div>,
              <div key="s" className="text-xs">
                <p>{c.lastSyncAt ? formatDateTime(c.lastSyncAt) : 'Nunca'}</p>
                {c.lastSyncNote && <p className="text-muted-foreground">{c.lastSyncNote}</p>}
              </div>,
              canManage ? (
                <div key="a" className="flex max-w-[320px] flex-wrap gap-2">
                  <ActionDialog label="Probar conexión" title={`Probar conexión con ${c.name}`} description="Se consulta la tienda con las credenciales guardadas." endpoint={`/api/canales/${c.id}/probar`} fields={[]} icon="check" variant="outline" size="sm" submitLabel="Probar" />
                  <ActionDialog label="Registrar avisos" title={`Registrar avisos en ${c.name}`} description={`La tienda enviará los pedidos a ${webhookUrl(c.id, base)}.`} endpoint={`/api/canales/${c.id}/webhooks`} fields={[]} icon="send" variant="outline" size="sm" submitLabel="Registrar" />
                  <ActionDialog label="Vincular productos" title={`Vincular productos de ${c.name}`} description="Se leen las variantes de la tienda y se emparejan con el catálogo por SKU. No cambia nada en la tienda." endpoint={`/api/canales/${c.id}/vincular`} fields={[]} icon="search" variant="outline" size="sm" submitLabel="Vincular" />
                  <ActionDialog label="Publicar stock y precios" title={`Publicar en ${c.name}`} description={`Se envía a la tienda el stock disponible${c.syncPrices ? ' y el precio con IVA' : ''} de los ${c._count.products} productos vinculados.`} endpoint={`/api/canales/${c.id}/sincronizar`} fields={[]} icon="package" variant="outline" size="sm" submitLabel="Publicar" />
                  <ActionDialog label="Editar" title={`Editar ${c.name}`} description="Deje en blanco las credenciales para conservar las actuales." endpoint={`/api/canales/${c.id}`} method="PATCH" icon="check" variant="outline" size="sm" submitLabel="Guardar"
                    fields={[
                      { name: 'name', label: 'Nombre', defaultValue: c.name },
                      { name: 'status', label: 'Estado', type: 'select', options: [{ value: 'ACTIVO', label: 'Activo' }, { value: 'INACTIVO', label: 'Inactivo (no recibe ni publica)' }], defaultValue: c.status },
                      { name: 'warehouseId', label: 'Bodega', type: 'select', options: warehouseOptions(whs), defaultValue: c.warehouseId ?? whs.find((w) => w.isMain)?.id },
                      { name: 'stockBuffer', label: 'Colchón de stock', type: 'number', defaultValue: String(c.stockBuffer) },
                      { name: 'syncPrices', label: 'Publicar precios', type: 'select', options: YES_NO, defaultValue: c.syncPrices ? 'si' : 'no' },
                      { name: 'pricesIncludeTax', label: 'Precios con IVA incluido', type: 'select', options: YES_NO, defaultValue: c.pricesIncludeTax ? 'si' : 'no' },
                      ...(c.platform === 'SHOPIFY'
                        ? [
                            { name: 'clientId', label: 'Client ID nuevo' },
                            { name: 'clientSecret', label: 'Client secret nuevo', type: 'password' as const },
                            { name: 'accessToken', label: 'O token de acceso nuevo', type: 'password' as const },
                            { name: 'webhookSecret', label: 'Secreto de avisos nuevo', type: 'password' as const },
                          ]
                        : [
                            { name: 'consumerKey', label: 'Consumer key nueva', type: 'password' as const },
                            { name: 'consumerSecret', label: 'Consumer secret nueva', type: 'password' as const },
                          ]),
                    ]} />
                </div>
              ) : (
                <span key="a" className="text-xs text-muted-foreground">Solo lectura</span>
              ),
            ],
          }
        })}
      />
    </div>
  )
}
