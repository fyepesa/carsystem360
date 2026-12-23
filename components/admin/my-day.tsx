import Link from 'next/link'
import { ArrowRight, CheckCircle2 } from 'lucide-react'
import type { MyDayTask, MyDayTone } from '@/lib/mi-dia'

const TONE: Record<MyDayTone, string> = {
  red: 'bg-destructive/10 text-destructive',
  orange: 'bg-orange/10 text-orange-dark dark:text-orange-light',
  electric: 'bg-electric/10 text-electric dark:text-blue-300',
}

/** «Mi día»: tareas pendientes de la persona, de la más urgente a la menos. Primer bloque del Dashboard. */
export async function MyDay({ tasks }: { tasks: Promise<MyDayTask[]> }) {
  const all = await tasks
  if (!all.length) return null
  const pending = all.filter((t) => t.count > 0)
  const clear = all.filter((t) => t.count === 0)
  return (
    <section aria-labelledby="mi-dia" className="space-y-3 px-4 pt-4 sm:px-6 lg:px-8">
      <h1 id="mi-dia" className="text-2xl font-bold tracking-tight">Mi día</h1>
      {pending.length > 0 ? (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {pending.map((t) => (
            <li key={t.key} className="surface-card flex flex-col p-5">
              <div className="flex items-start gap-3">
                <span className={`grid h-10 min-w-10 shrink-0 place-items-center rounded-lg px-2 text-lg font-bold ${TONE[t.tone]}`}>{t.count}</span>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold">{t.title}</h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">{t.hint}</p>
                </div>
              </div>
              {t.items.length > 0 && (
                <ul className="mt-3 space-y-1.5">
                  {t.items.map((i) => (
                    <li key={i.id} className="rounded-md bg-muted/50 px-3 py-1.5 text-xs">
                      <p className="truncate font-medium">{i.label}</p>
                      <p className="truncate text-muted-foreground">{i.detail}</p>
                    </li>
                  ))}
                </ul>
              )}
              <Link href={t.href} className="mt-auto inline-flex items-center gap-1 pt-3 text-sm font-medium text-electric hover:underline dark:text-blue-300">
                {t.count > t.items.length && t.items.length > 0 ? `Ver las ${t.count}` : 'Abrir'} <ArrowRight className="h-3.5 w-3.5" />
                <span className="sr-only">: {t.title}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="surface-card p-5 text-sm">No tiene pendientes. Todo está al día.</p>
      )}
      {pending.length > 0 && clear.length > 0 && (
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <CheckCircle2 className="mt-px h-3.5 w-3.5 shrink-0 text-turquoise" /> Al día: {clear.map((t) => t.title.toLowerCase()).join(', ')}.
        </p>
      )}
    </section>
  )
}
