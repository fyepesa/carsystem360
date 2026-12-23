import Link from 'next/link'

/** Filtros rápidos de una lista (?filtro=…). El filtro activo se quita volviendo a «Todos». */
export function FilterBar({ base, options, active }: { base: string; options: Record<string, { label: string }>; active: string | null }) {
  const chips = [{ id: null as string | null, label: 'Todos' }, ...Object.entries(options).map(([id, o]) => ({ id: id as string | null, label: o.label }))]
  return (
    <nav aria-label="Filtros" className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium text-muted-foreground">Mostrar:</span>
      {chips.map((c) => (
        <Link
          key={c.id ?? 'todos'}
          href={c.id ? `${base}?filtro=${c.id}` : base}
          aria-current={active === c.id ? 'true' : undefined}
          className={`rounded-full border px-3 py-1 text-xs font-medium transition ${active === c.id ? 'border-transparent bg-navy text-white dark:bg-electric' : 'bg-background hover:bg-muted'}`}
        >
          {c.label}
        </Link>
      ))}
    </nav>
  )
}
