import type { Metadata } from 'next'
import { requireStaff } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { hasPermission } from '@/lib/rbac'
import { formatCOP, formatInt } from '@/lib/format'
import { ActionDialog, type ActionField } from '@/components/admin/action-dialog'
import { DataTable, LoadError, ModuleHeader, Pill, RoleActions } from '@/components/admin/module-ui'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Catálogo y Productos' }

const yesNoOpts = [
  { value: 'si', label: 'Sí' },
  { value: 'no', label: 'No' },
]

export default async function CatalogoPage() {
  const user = await requireStaff('catalog.view', '/admin/catalogo')
  const canManage = hasPermission(user.role, 'catalog.manage')
  const canPrice = hasPermission(user.role, 'catalog.price')

  let products: Awaited<ReturnType<typeof loadProducts>> = []
  let categories: { id: string; name: string }[] = []
  let suppliers: { id: string; name: string }[] = []
  let failed = false
  async function loadProducts() {
    return prisma.product.findMany({
      where: { deletedAt: null },
      orderBy: [{ name: 'asc' }],
      select: {
        id: true, sku: true, name: true, brand: true, price: true, cost: true, taxRate: true, minStock: true,
        stockOnHand: true, stockReserved: true, published: true, active: true, description: true, compatibilityText: true,
        categoryId: true, supplierId: true, category: { select: { name: true } }, supplier: { select: { name: true } },
      },
    })
  }
  try {
    ;[products, categories, suppliers] = await Promise.all([
      loadProducts(),
      prisma.productCategory.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true } }),
      prisma.supplier.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    ])
  } catch (e) {
    console.error('No se pudo cargar el catálogo', e)
    failed = true
  }

  const catOpts = categories.map((c) => ({ value: c.id, label: c.name }))
  const supOpts = [{ value: '', label: 'Sin proveedor' }, ...suppliers.map((s) => ({ value: s.id, label: s.name }))]
  const lowStock = products.filter((p) => p.stockOnHand <= p.minStock && p.minStock > 0).length

  const createFields: ActionField[] = [
    { name: 'sku', label: 'SKU', required: true, placeholder: 'Ej: FR-205', hint: 'Código único del producto.' },
    { name: 'name', label: 'Nombre', required: true, full: true },
    { name: 'categoryId', label: 'Categoría', type: 'select', required: true, options: catOpts },
    { name: 'brand', label: 'Marca' },
    { name: 'supplierId', label: 'Proveedor', type: 'select', options: supOpts },
    { name: 'price', label: 'Precio (COP)', type: 'number', min: 0, required: true },
    { name: 'cost', label: 'Costo inicial (COP, sin IVA)', type: 'number', min: 0, hint: 'Luego se vuelve costo promedio ponderado con cada recepción.' },
    { name: 'taxRate', label: 'IVA (%)', type: 'number', min: 0, defaultValue: '19' },
    { name: 'minStock', label: 'Stock mínimo', type: 'number', min: 0, defaultValue: '0' },
    { name: 'initialStock', label: 'Stock inicial', type: 'number', min: 0, defaultValue: '0', hint: 'Queda como saldo inicial en la bodega principal.' },
    { name: 'published', label: 'Publicado', type: 'select', options: yesNoOpts, defaultValue: 'si' },
    { name: 'active', label: 'Activo', type: 'select', options: yesNoOpts, defaultValue: 'si' },
    { name: 'compatibilityText', label: 'Compatibilidad (texto)', type: 'textarea' },
    { name: 'description', label: 'Descripción', type: 'textarea' },
  ]

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <ModuleHeader
        icon="Package"
        title="Catálogo y Productos"
        description="Productos, precios y estado de publicación. El stock se gestiona desde Inventario; aquí se definen precios y parámetros."
        actions={
          canManage ? (
            <>
              <ActionDialog label="Nueva categoría" title="Crear categoría" endpoint="/api/catalogo/categorias" icon="plus" variant="outline"
                fields={[{ name: 'name', label: 'Nombre de la categoría', required: true, full: true }]} submitLabel="Crear categoría" />
              <ActionDialog label="Nuevo producto" title="Crear producto" endpoint="/api/catalogo/productos" icon="package"
                description="El SKU debe ser único. El stock inicial se registra como movimiento de inventario."
                fields={createFields} submitLabel="Crear producto" />
            </>
          ) : undefined
        }
      />
      <RoleActions items={[{ label: 'Consultar catálogo', allowed: true }, { label: 'Crear y editar productos', allowed: canManage }, { label: 'Cambiar precios de lista', allowed: canPrice }]} />
      {failed ? (
        <LoadError what="el catálogo" />
      ) : (
        <DataTable
          title={`Productos (${products.length})`}
          subtitle={lowStock > 0 ? `${lowStock} producto(s) en o bajo el stock mínimo.` : 'Todos los productos sobre el stock mínimo.'}
          columns={['SKU', 'Producto', 'Categoría', 'Precio', 'Stock', 'Estado', ...(canManage || canPrice ? ['Acción'] : [])]}
          minWidth={980}
          empty="No hay productos registrados."
          rows={products.map((p) => {
            const low = p.stockOnHand <= p.minStock && p.minStock > 0
            return {
              key: p.id,
              cells: [
                <span key="s" className="font-mono text-xs font-semibold">{p.sku}</span>,
                <div key="n"><p className="font-medium">{p.name}</p>{p.brand && <p className="text-xs text-muted-foreground">{p.brand}</p>}</div>,
                <span key="c" className="text-xs">{p.category?.name ?? '—'}</span>,
                <span key="p" className="whitespace-nowrap text-xs font-semibold">{formatCOP(Number(p.price))}</span>,
                <div key="k" className="text-xs"><span className={low ? 'font-semibold text-destructive' : ''}>{formatInt(p.stockOnHand)}</span>{p.stockReserved > 0 && <span className="text-muted-foreground"> ({formatInt(p.stockReserved)} res.)</span>}{low && <Pill tone="red">Bajo mínimo</Pill>}</div>,
                <div key="e" className="flex flex-wrap gap-1">{p.active ? <Pill tone="turquoise">Activo</Pill> : <Pill tone="muted">Inactivo</Pill>}{p.published ? <Pill tone="electric">Publicado</Pill> : <Pill tone="orange">Oculto</Pill>}</div>,
                ...(canManage || canPrice
                  ? [
                      <div key="acc" className="flex flex-wrap gap-2">
                      {canPrice && (
                        <ActionDialog label="Precio" title={`Cambiar precio de ${p.sku}`} description={`Precio actual: ${formatCOP(Number(p.price))}${p.cost !== null ? ` · costo ${formatCOP(Number(p.cost))}` : ''}. El nuevo precio debe respetar el margen mínimo.`}
                          endpoint={`/api/catalogo/productos/${p.id}/precio`} method="PATCH" icon="check" variant="outline" size="sm" submitLabel="Cambiar precio"
                          fields={[
                            { name: 'price', label: 'Nuevo precio (COP, sin IVA)', type: 'number', min: 0, required: true, defaultValue: String(Number(p.price)) },
                            { name: 'reason', label: 'Motivo del cambio', type: 'textarea', required: true },
                          ]} />
                      )}
                      {canManage && (
                      <ActionDialog key="ed" label="Editar" title={`Editar ${p.sku}`} endpoint={`/api/catalogo/productos/${p.id}`} method="PATCH" icon="check" variant="outline" size="sm"
                        submitLabel="Guardar cambios"
                        fields={[
                          { name: 'name', label: 'Nombre', required: true, full: true, defaultValue: p.name },
                          { name: 'categoryId', label: 'Categoría', type: 'select', required: true, options: catOpts, defaultValue: p.categoryId },
                          { name: 'brand', label: 'Marca', defaultValue: p.brand ?? '' },
                          { name: 'supplierId', label: 'Proveedor', type: 'select', options: supOpts, defaultValue: p.supplierId ?? '' },
                          { name: 'cost', label: 'Costo promedio (COP)', type: 'number', min: 0, defaultValue: p.cost !== null ? String(Number(p.cost)) : '', hint: p.stockOnHand > 0 ? 'Lo calcula el sistema con cada recepción; con existencias no se edita.' : 'Sin existencias: puede fijar un costo de referencia.' },
                          { name: 'taxRate', label: 'IVA (%)', type: 'number', min: 0, defaultValue: String(Number(p.taxRate)) },
                          { name: 'minStock', label: 'Stock mínimo', type: 'number', min: 0, defaultValue: String(p.minStock) },
                          { name: 'published', label: 'Publicado', type: 'select', options: yesNoOpts, defaultValue: p.published ? 'si' : 'no' },
                          { name: 'active', label: 'Activo', type: 'select', options: yesNoOpts, defaultValue: p.active ? 'si' : 'no' },
                          { name: 'compatibilityText', label: 'Compatibilidad (texto)', type: 'textarea', defaultValue: p.compatibilityText ?? '' },
                          { name: 'description', label: 'Descripción', type: 'textarea', defaultValue: p.description ?? '' },
                        ]} />
                      )}
                      </div>,
                    ]
                  : []),
              ],
            }
          })}
        />
      )}
    </div>
  )
}
