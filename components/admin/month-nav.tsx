import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { addMonths, monthName } from '@/lib/meses'

/** Mes anterior y siguiente. `base` ya trae los demás parámetros de la vista. */
export function MonthNav({ month, base }: { month: string; base: string }) {
  const href = (n: number) => `${base}&mes=${addMonths(month, n)}`
  const cls = 'grid h-10 w-10 place-items-center rounded-lg border bg-background hover:bg-muted'
  return (
    <nav aria-label="Mes" className="flex items-center gap-2">
      <Link href={href(-1)} className={cls} aria-label="Mes anterior"><ChevronLeft className="h-4 w-4" /></Link>
      <p className="min-w-[10rem] text-center text-sm font-semibold first-letter:uppercase">{monthName(month)}</p>
      <Link href={href(1)} className={cls} aria-label="Mes siguiente"><ChevronRight className="h-4 w-4" /></Link>
    </nav>
  )
}
