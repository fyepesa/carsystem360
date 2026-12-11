// Punto de reorden con datos: productos bajo el mínimo y avisos internos al equipo de compras y bodega.
import { prisma } from '@/lib/db'
import { hasPermission, type RoleCode } from '@/lib/rbac'
import { groupBySupplier, reorderLine, type ReorderProduct } from '@/lib/reorden-rules'

const OPEN_PO = ['BORRADOR', 'ENVIADA']

/** Productos activos con mínimo definido, con lo pendiente de recibir en órdenes abiertas. */
export async function loadReorderProducts(ids?: string[]): Promise<ReorderProduct[]> {
  const [products, pending] = await Promise.all([
    prisma.product.findMany({
      where: { deletedAt: null, active: true, minStock: { gt: 0 }, ...(ids ? { id: { in: ids } } : {}) },
      select: {
        id: true, sku: true, name: true, stockOnHand: true, stockReserved: true, minStock: true, cost: true, supplierId: true,
        supplier: { select: { name: true, leadTimeDays: true, active: true } },
      },
    }),
    prisma.purchaseOrderItem.findMany({
      where: { purchaseOrder: { status: { in: OPEN_PO } }, ...(ids ? { productId: { in: ids } } : {}) },
      select: { productId: true, quantity: true, quantityReceived: true },
    }),
  ])
  const onOrder = new Map<string, number>()
  for (const i of pending) onOrder.set(i.productId, (onOrder.get(i.productId) ?? 0) + Math.max(0, i.quantity - i.quantityReceived))
  return products.map((p) => ({
    id: p.id, sku: p.sku, name: p.name, stockOnHand: p.stockOnHand, stockReserved: p.stockReserved, minStock: p.minStock,
    onOrder: onOrder.get(p.id) ?? 0, cost: p.cost === null ? null : Number(p.cost),
    supplierId: p.supplier?.active === false ? null : p.supplierId, supplierName: p.supplier?.active === false ? null : (p.supplier?.name ?? null),
    leadTimeDays: p.supplier?.leadTimeDays ?? null,
  }))
}

export async function loadReorderGroups() {
  return groupBySupplier(await loadReorderProducts())
}

export async function countReorder(): Promise<number> {
  return (await loadReorderProducts()).filter((p) => reorderLine(p)).length
}

const ALERT_ROLES: RoleCode[] = ['ADMIN', 'GERENCIA', 'COORDINACION', 'ASESOR', 'BODEGA', 'LOGISTICA', 'MARKETING']

/**
 * Después de una venta o salida: si algún producto quedó en el punto de reorden, avisa (campana de
 * notificaciones) a quienes gestionan compras o mueven inventario. Un aviso por producto cada 24 h.
 * Se llama FUERA de la transacción y nunca lanza error: el aviso no debe tumbar la venta.
 */
export async function alertReorder(productIds: string[]): Promise<number> {
  try {
    const ids = [...new Set(productIds)]
    if (ids.length === 0) return 0
    const lines = (await loadReorderProducts(ids)).map(reorderLine).filter((l) => l !== null)
    if (lines.length === 0) return 0
    const roles = ALERT_ROLES.filter((r) => hasPermission(r, 'purchasing.manage') || hasPermission(r, 'inventory.move'))
    const users = await prisma.user.findMany({ where: { roleCode: { in: roles }, active: true, deletedAt: null }, select: { id: true } })
    if (users.length === 0) return 0
    const since = new Date(Date.now() - 24 * 3_600_000)
    let sent = 0
    for (const l of lines) {
      const title = `Reorden: ${l.sku} bajo el mínimo`
      const recent = await prisma.notification.findFirst({ where: { type: 'REORDEN', title, createdAt: { gte: since } }, select: { id: true } })
      if (recent) continue
      const message = `${l.name}: ${l.available} disponible(s), mínimo ${l.minStock}${l.onOrder ? `, ${l.onOrder} en camino` : ''}. Sugerido comprar ${l.suggested}${l.supplierName ? ` a ${l.supplierName}` : ''}.`
      await prisma.notification.createMany({ data: users.map((u) => ({ userId: u.id, type: 'REORDEN', title, message, link: '/admin/compras?vista=reorden' })) })
      sent++
    }
    return sent
  } catch (e) {
    console.error('No se pudo generar el aviso de reorden', e)
    return 0
  }
}
