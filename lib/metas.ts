// Metas de ventas por asesor y mes. Se guardan en SystemSetting: «metas.asesor.AAAA-MM» → {"A01": 5000000}.
// Venta = pedidos del mes que salieron de una cotización del asesor, sin IVA y con el descuento restado.
import { prisma } from '@/lib/db'
import { colombiaToday } from '@/lib/logistics'
import { addMonths, daysInMonth, monthRange } from '@/lib/meses'

export const ADVISOR_GOAL_PREFIX = 'metas.asesor.'
export type Goals = Record<string, number>

export function parseGoals(raw?: string | null): Goals {
  try {
    const o: unknown = JSON.parse(raw ?? '{}')
    if (!o || typeof o !== 'object' || Array.isArray(o)) return {}
    return Object.fromEntries(Object.entries(o).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]) && e[1] > 0))
  } catch {
    return {}
  }
}

/** Parte del mes ya transcurrida (0 a 1), contando el día de hoy. */
export function monthProgress(month: string, today = colombiaToday()): number {
  const current = today.slice(0, 7)
  if (month !== current) return month < current ? 1 : 0
  return Number(today.slice(8, 10)) / daysInMonth(month)
}

export type GoalStatus = 'CUMPLIDA' | 'EN_RITMO' | 'ATRASADA' | 'NO_CUMPLIDA' | 'POR_INICIAR' | 'SIN_META'
export function goalStatus(sales: number, goal: number | null, progress: number): GoalStatus {
  if (!goal) return 'SIN_META'
  if (sales >= goal) return 'CUMPLIDA'
  if (progress >= 1) return 'NO_CUMPLIDA'
  if (progress <= 0) return 'POR_INICIAR'
  return sales >= goal * progress ? 'EN_RITMO' : 'ATRASADA'
}

export async function goalsFor(month: string): Promise<Goals> {
  const s = await prisma.systemSetting.findUnique({ where: { key: `${ADVISOR_GOAL_PREFIX}${month}` }, select: { value: true } })
  return parseGoals(s?.value)
}

async function salesByAdvisor(month: string, code?: string): Promise<Map<string | null, { sales: number; orders: number }>> {
  const { from, to } = monthRange(month)
  const orders = await prisma.order.findMany({
    where: { date: { gte: from, lt: to }, status: { notIn: ['CANCELADO', 'DEVUELTO'] }, ...(code ? { quotation: { advisorCode: code } } : {}) },
    select: { subtotal: true, discount: true, quotation: { select: { advisorCode: true } } },
  })
  const out = new Map<string | null, { sales: number; orders: number }>()
  for (const o of orders) {
    const k = o.quotation?.advisorCode ?? null
    const a = out.get(k) ?? { sales: 0, orders: 0 }
    out.set(k, { sales: a.sales + Number(o.subtotal) - Number(o.discount), orders: a.orders + 1 })
  }
  return out
}

export interface GoalRow { code: string; name: string; active: boolean; goal: number | null; previousGoal: number | null; sales: number; orders: number; pct: number | null; status: GoalStatus }

const row = (goal: number | null, a: { sales: number; orders: number } | undefined, progress: number) => {
  const sales = a?.sales ?? 0
  return { goal, sales, orders: a?.orders ?? 0, pct: goal ? sales / goal : null, status: goalStatus(sales, goal, progress) }
}

/** Avance del equipo. Aparecen los asesores activos y quienes tengan meta o ventas en el mes. */
export async function teamGoals(month: string): Promise<{ rows: GoalRow[]; unassigned: { sales: number; orders: number }; progress: number }> {
  const [goals, previous, sales, people] = await Promise.all([
    goalsFor(month), goalsFor(addMonths(month, -1)), salesByAdvisor(month),
    prisma.employee.findMany({ orderBy: { code: 'asc' }, select: { code: true, label: true, user: { select: { name: true, active: true, deletedAt: true, roleCode: true } } } }),
  ])
  const progress = monthProgress(month)
  const rows = people.flatMap((p): GoalRow[] => {
    const active = !!p.user?.active && !p.user.deletedAt && p.user.roleCode === 'ASESOR'
    if (!active && !goals[p.code] && !sales.has(p.code)) return []
    return [{ code: p.code, name: p.user?.name ?? p.label, active, previousGoal: previous[p.code] ?? null, ...row(goals[p.code] ?? null, sales.get(p.code), progress) }]
  })
  return { rows, unassigned: sales.get(null) ?? { sales: 0, orders: 0 }, progress }
}

/** Avance de una persona, o null si no tiene meta en el mes. */
export async function ownGoal(code: string | null, month: string) {
  if (!code) return null
  const goal = (await goalsFor(month))[code]
  if (!goal) return null
  const progress = monthProgress(month)
  return { ...row(goal, (await salesByAdvisor(month, code)).get(code), progress), goal, progress }
}
