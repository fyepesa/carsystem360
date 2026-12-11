import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api'
import { hasPermission } from '@/lib/rbac'

export const dynamic = 'force-dynamic'

const yesNo = z.enum(['si', 'no']).transform((v) => v === 'si')

const schema = z.object({
  name: reqText('El nombre', 160, 3),
  categoryId: z.string({ error: 'Seleccione la categoría.' }).min(1, { message: 'Seleccione la categoría.' }),
  brand: optText(80),
  supplierId: optText(40),
  description: optText(400),
  compatibilityText: optText(400),
  // Opcional: el precio de lista se cambia en /precio (solo gerencia). Si llega distinto al actual sin permiso, se rechaza.
  price: z.coerce.number({ error: 'El precio debe ser un número.' }).min(0, { message: 'El precio no puede ser negativo.' }).max(1_000_000_000).optional(),
  cost: z.coerce.number().min(0).max(1_000_000_000).optional(),
  taxRate: z.coerce.number().min(0).max(100),
  minStock: z.coerce.number().int().min(0).max(1_000_000),
  published: yesNo,
  active: yesNo,
})

/** Edita un producto (catalog.manage). No cambia el SKU ni el stock (eso es de Inventario). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('catalog.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const existing = await prisma.product.findFirst({ where: { id, deletedAt: null }, select: { id: true, sku: true, price: true, cost: true, stockOnHand: true } })
    if (!existing) return badRequest('El producto no existe.', 404)
    // Con existencias, el costo es el promedio ponderado que calcula el sistema en cada recepción: cambiarlo a
    // mano descuadraría el valor del inventario frente a Contabilidad. Sin existencias sí se edita (costo de referencia).
    const newCost = d.cost ?? null
    const oldCost = existing.cost === null ? null : Number(existing.cost)
    const costChanged = newCost === null ? oldCost !== null : oldCost === null || Math.abs(newCost - oldCost) >= 0.005
    if (costChanged && existing.stockOnHand > 0) {
      return badRequest(`El costo de ${existing.sku} es su costo promedio ponderado (${oldCost ?? 'sin costo'}) y se actualiza solo con cada recepción de mercancía. Con existencias no se edita a mano.`, 409)
    }
    const priceChanged = d.price !== undefined && d.price !== Number(existing.price)
    if (priceChanged && !hasPermission(g.user.role, 'catalog.price')) {
      await audit(g.user, 'INTENTO_CAMBIO_PRECIO_DENEGADO', 'Product', id, { sku: existing.sku, precioActual: Number(existing.price), precioIntentado: d.price })
      return badRequest('Solo gerencia puede cambiar precios de lista.', 403)
    }
    const category = await prisma.productCategory.findUnique({ where: { id: d.categoryId }, select: { id: true } })
    if (!category) return badRequest('La categoría seleccionada no existe.')
    if (d.supplierId) {
      const sup = await prisma.supplier.findUnique({ where: { id: d.supplierId }, select: { id: true } })
      if (!sup) return badRequest('El proveedor seleccionado no existe.')
    }
    await prisma.product.update({
      where: { id },
      data: {
        name: d.name, categoryId: d.categoryId, brand: d.brand ?? null, supplierId: d.supplierId ?? null,
        description: d.description ?? null, compatibilityText: d.compatibilityText ?? null,
        ...(priceChanged ? { price: d.price } : {}), ...(costChanged ? { cost: newCost } : {}), taxRate: d.taxRate, minStock: d.minStock, published: d.published, active: d.active,
      },
    })
    await audit(g.user, 'EDITAR_PRODUCTO', 'Product', id, { sku: existing.sku, ...(priceChanged ? { precioAnterior: Number(existing.price), precioNuevo: d.price } : {}) })
    return NextResponse.json({ message: `Producto ${existing.sku} actualizado.` })
  } catch (e) {
    return serverError('Error editando producto', e)
  }
}
