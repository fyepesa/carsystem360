import { ORDER_LABEL, ORDER_STEPS, stepsDone } from '@/lib/portal'

/** Avance de un pedido en curso: confirmado, en preparación, despachado y entregado. */
export function OrderProgress({ status }: { status: string }) {
  const done = stepsDone(status)
  return (
    <ol className="mt-3 grid grid-cols-4 gap-1.5" aria-label={`Avance: ${ORDER_LABEL[status] ?? status}`}>
      {ORDER_STEPS.map((s, i) => (
        <li key={s} aria-current={i === done - 1 ? 'step' : undefined}>
          <span className={`block h-1.5 rounded-full ${i < done ? 'bg-turquoise' : 'bg-border'}`} />
          <span className={`mt-1 block text-[11px] leading-tight ${i < done ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>{ORDER_LABEL[s]}</span>
        </li>
      ))}
    </ol>
  )
}
