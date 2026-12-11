// Lecturas de bodegas para las pantallas (las escrituras viven en lib/stock.ts).
import { prisma } from '@/lib/db'

export type WarehouseOption = { id: string; code: string; name: string; isMain: boolean; active: boolean }

/** Bodegas ordenadas (principal primero). Si aún no hay ninguna, crea la principal. */
export async function listWarehouses(includeInactive = false): Promise<WarehouseOption[]> {
  const select = { id: true, code: true, name: true, isMain: true, active: true } as const
  let rows = await prisma.warehouse.findMany({ where: includeInactive ? {} : { active: true }, orderBy: [{ isMain: 'desc' }, { name: 'asc' }], select })
  if (rows.length === 0 && (await prisma.warehouse.count()) === 0) {
    const { mainWarehouseId } = await import('@/lib/stock')
    await prisma.$transaction((tx) => mainWarehouseId(tx))
    rows = await prisma.warehouse.findMany({ orderBy: [{ isMain: 'desc' }, { name: 'asc' }], select })
  }
  return rows
}

export const warehouseOptions = (ws: WarehouseOption[]) => ws.filter((w) => w.active).map((w) => ({ value: w.id, label: w.isMain ? `${w.name} (principal)` : w.name }))
