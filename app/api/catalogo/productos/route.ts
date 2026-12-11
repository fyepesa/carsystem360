import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api'
import { FlowError, adjustStock } from '@/lib/stock'

export const dynamic = 'force-dynamic'

const yesNo = (def: 'si' | 'no') =>
  z.enum(['si', 'no']).default(def).transform((v) => v === 'si')

const schema = z.object({
  sku: reqText('El SKU', 40, 2).transform((v) => v.toUpperCase()),
  name: reqText('El nombre', 160, 3),
  categoryId: z.string({ error: 'Seleccione la categoría.' }).min(1, { message: 'Seleccione la categoría.' }),
  brand: optText(80),
  supplierId: optText(40),
  description: optText(400),
  compatibilityText: optText(400),
  price: z.coerce.number({ error: 'El precio debe ser un número.' }).min(0, { message: 'El precio no puede ser negativo.' }).max(1_000_000_000, { message: 'Precio demasiado alto.' }),
  cost: z.coerce.number().min(0, { message: 'El costo no puede ser negativo.' }).max(1_000_000_000).optional(),
  taxRate: z.coerce.number().min(0).max(100).default(19),
  minStock: z.coerce.number().int({ message: 'El mínimo debe ser entero.' }).min(0).max(1_000_000).default(0),
  warehouseId: optText(40),
  initialStock: z.coerce.number().int({ message: 'El stock debe ser entero.' }).min(0).max(1_000_000).default(0),
  published: yesNo('si'),
  active: yesNo('si'),
})

/** Crea un producto (catalog.manage). El stock inicial, si se indica, queda como movimiento SALDO_INICIAL. */
export async function POST(req: Request) {
  const g = await apiGuard('catalog.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const category = await prisma.productCategory.findUnique({ where: { id: d.categoryId }, select: { id: true } })
    if (!category) return badRequest('La categoría seleccionada no existe.')
    if (d.supplierId) {
      const sup = await prisma.supplier.findUnique({ where: { id: d.supplierId }, select: { id: true } })
      if (!sup) return badRequest('El proveedor seleccionado no existe.')
    }
    const dup = await prisma.product.findUnique({ where: { sku: d.sku }, select: { id: true } })
    if (dup) return badRequest(`Ya existe un producto con el SKU ${d.sku}.`, 409)

    const created = await prisma.$transaction(async (tx) => {
      const product = await tx.product.create({
        data: {
          sku: d.sku, name: d.name, categoryId: d.categoryId, brand: d.brand ?? null, supplierId: d.supplierId ?? null,
          description: d.description ?? null, compatibilityText: d.compatibilityText ?? null,
          price: d.price, cost: d.cost ?? null, taxRate: d.taxRate, minStock: d.minStock,
          stockOnHand: 0, published: d.published, active: d.active, sourceFile: 'crm',
        },
        select: { id: true, sku: true },
      })
      if (d.initialStock > 0) {
        // El saldo inicial entra a la bodega indicada (o la principal) al costo registrado.
        await adjustStock(tx, { productId: product.id, warehouseId: d.warehouseId, delta: d.initialStock, type: 'SALDO_INICIAL', reason: 'Stock inicial al crear el producto' }, g.user)
      }
      return product
    })
    await audit(g.user, 'CREAR_PRODUCTO', 'Product', created.id, { sku: created.sku, nombre: d.name, precio: d.price, stockInicial: d.initialStock })
    return NextResponse.json({ message: `Producto ${created.sku} creado.` }, { status: 201 })
  } catch (e) {
    if (e instanceof FlowError) return badRequest(e.message, e.status)
    return serverError('Error creando producto', e)
  }
}
