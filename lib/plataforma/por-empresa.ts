// Tareas programadas en multiempresa: la misma tarea se ejecuta una vez por cada empresa activa,
// cada una en su propio esquema. El error de una empresa no detiene a las demás.
import { PRINCIPAL, basePrisma, runAsCompany, type Tenant } from '@/lib/plataforma/tenancy'

/** Empresas activas (la principal primero). Con `module`, solo las que tienen ese módulo habilitado. */
export async function activeTenants(module?: string): Promise<Tenant[]> {
  let rows: { id: string; slug: string; schemaName: string; modules: string[] }[] = []
  try {
    rows = await basePrisma.company.findMany({
      where: { isPrincipal: false, status: 'APROBADA', provisionedAt: { not: null }, ...(module ? { modules: { has: module } } : {}) },
      select: { id: true, slug: true, schemaName: true, modules: true },
      orderBy: { createdAt: 'asc' },
    })
  } catch (e) {
    // Antes de aplicar la migración multiempresa la tabla no existe: solo la principal.
    console.error('No se pudo leer la lista de empresas', e)
  }
  return [PRINCIPAL, ...rows.map((r) => ({ companyId: r.id, schema: r.schemaName, slug: r.slug }))]
}

export async function forEachCompany<T>(fn: () => Promise<T>, module?: string): Promise<Record<string, T | { error: string }>> {
  const out: Record<string, T | { error: string }> = {}
  for (const t of await activeTenants(module)) {
    try {
      out[t.slug ?? t.companyId] = await runAsCompany(t, fn)
    } catch (e) {
      console.error(`Tarea programada falló en la empresa ${t.slug}`, e)
      out[t.slug ?? t.companyId] = { error: e instanceof Error ? e.message.slice(0, 200) : 'Error' }
    }
  }
  return out
}
