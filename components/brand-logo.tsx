import { Gauge } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Logotipo provisional de texto: CARSYSTEM 360° */
export function BrandLogo({
  className,
  compact = false,
  tone = 'light',
  subtitle = 'Repuestos S.A.S.',
}: {
  className?: string
  compact?: boolean
  tone?: 'light' | 'dark'
  subtitle?: string
}) {
  return (
    <div className={cn('flex items-center gap-2.5 select-none', className)}>
      <span
        className={cn(
          'grid h-9 w-9 shrink-0 place-items-center rounded-lg shadow-sm',
          tone === 'light' ? 'bg-white/10 text-white ring-1 ring-white/20' : 'bg-navy text-white',
        )}
        aria-hidden="true"
      >
        <Gauge className="h-5 w-5" />
      </span>
      {!compact && (
        <span className="flex flex-col leading-none">
          <span
            className={cn(
              'text-[15px] font-extrabold tracking-tight',
              tone === 'light' ? 'text-white' : 'text-navy dark:text-white',
            )}
          >
            CARSYSTEM <span className="text-orange">360°</span>
          </span>
          <span
            className={cn(
              'mt-1 text-[10px] font-medium uppercase tracking-[0.18em]',
              tone === 'light' ? 'text-white/60' : 'text-muted-foreground',
            )}
          >
            {subtitle}
          </span>
        </span>
      )}
    </div>
  )
}
