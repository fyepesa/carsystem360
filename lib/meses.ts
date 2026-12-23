// Mes calendario en hora de Colombia, como texto AAAA-MM.
import { colombiaToday } from '@/lib/logistics'

const NAMES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

export const isMonth = (v?: string | null): v is string => !!v && /^20\d{2}-(0[1-9]|1[0-2])$/.test(v)
export const currentMonth = () => colombiaToday().slice(0, 7)

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7)
}
export function daysInMonth(month: string): number {
  const [y, m] = month.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}
/** Desde el primer día a las 00:00 de Colombia hasta el primer día del mes siguiente (sin incluirlo). */
export function monthRange(month: string): { from: Date; to: Date } {
  return { from: new Date(`${month}-01T05:00:00.000Z`), to: new Date(`${addMonths(month, 1)}-01T05:00:00.000Z`) }
}
export function monthName(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return `${NAMES[m - 1]} de ${y}`
}
