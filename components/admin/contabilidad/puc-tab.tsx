import { prisma } from '@/lib/db'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill } from '@/components/admin/module-ui'
import { FilterForm, Note } from '@/components/admin/contabilidad/ui'

export async function PucTab(props: Parameters<typeof renderPucTab>[0]) {
  return renderPucTab(props).catch((e: unknown) => {
    console.error('No se pudo cargar el plan de cuentas', e)
    return <LoadError what="el plan de cuentas" />
  })
}

async function renderPucTab({ canManage, q }: { canManage: boolean; q?: string }) {
  const search = q?.trim().slice(0, 60)
  const [accounts, parents, used] = await Promise.all([
    prisma.ledgerAccount.findMany({
      where: search ? (/^\d+$/.test(search) ? { code: { startsWith: search } } : { name: { contains: search, mode: 'insensitive' } }) : {},
      orderBy: { code: 'asc' },
    }),
    prisma.ledgerAccount.findMany({ where: { parentCode: { not: null } }, select: { parentCode: true }, distinct: ['parentCode'] }),
    prisma.journalLine.groupBy({ by: ['accountId'], _count: { _all: true } }),
  ])
  const parentSet = new Set(parents.map((p) => p.parentCode))
  const usedMap = new Map(used.map((u) => [u.accountId, u._count._all]))
  const yesNo = [{ value: 'true', label: 'Sí' }, { value: 'false', label: 'No' }]
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <FilterForm vista="puc" fields={[{ name: 'q', label: 'Código o nombre', value: search, placeholder: 'p. ej. 13 o clientes' }]} submit="Buscar" />
        {canManage && (
          <ActionDialog label="Subcuenta o auxiliar" title="Nueva subcuenta o auxiliar" description="El código empieza por el de la cuenta padre (4 dígitos → 6, 6 → 8, 8 → 10). La cuenta padre deja de recibir movimiento, así que actualice la parametrización si la usaba."
            endpoint="/api/contabilidad/cuentas" fields={[
              { name: 'code', label: 'Código', required: true, placeholder: 'p. ej. 41350101' },
              { name: 'name', label: 'Nombre', required: true },
              { name: 'requiresThirdParty', label: 'Exige tercero', type: 'select', options: yesNo, placeholder: 'Igual que la cuenta padre' },
            ]} />
        )}
      </div>
      <Note>Plan Único de Cuentas para comerciantes (Decreto 2650 de 1993) como base. Es editable y debe validarlo el contador. Solo las cuentas sin subcuentas reciben movimiento.</Note>
      <DataTable title={`Plan de cuentas (${accounts.length})`} columns={['Código', 'Nombre', 'Naturaleza', 'Movimiento', 'Estado', ...(canManage ? ['Acciones'] : [])]} minWidth={900} empty="Sin cuentas con ese filtro."
        rows={accounts.map((a) => {
          const leaf = !parentSet.has(a.code)
          return {
            key: a.id,
            cells: [
              <span key="c" className={`font-mono text-xs ${a.level <= 2 ? 'font-bold' : ''}`}>{a.code}</span>,
              <span key="n" className={`text-xs ${a.level <= 2 ? 'font-semibold uppercase' : a.level >= 6 ? 'pl-4' : a.level === 4 ? 'pl-2' : ''}`}>{a.name}{a.requiresThirdParty ? <span className="text-muted-foreground"> · exige tercero</span> : null}</span>,
              <span key="t" className="text-xs">{a.nature === 'DEBITO' ? 'Débito' : 'Crédito'}</span>,
              <span key="m" className="text-xs">{leaf ? `Sí${usedMap.get(a.id) ? ` (${usedMap.get(a.id)} líneas)` : ''}` : 'No (tiene subcuentas)'}</span>,
              <Pill key="s" tone={a.active ? 'turquoise' : 'muted'}>{a.active ? 'Activa' : 'Inactiva'}</Pill>,
              ...(canManage ? [
                <ActionDialog key="a" label="Editar" title={`Editar ${a.code}`} endpoint={`/api/contabilidad/cuentas/${a.id}`} method="PATCH" icon="check" variant="outline" size="sm" fields={[
                  { name: 'name', label: 'Nombre', defaultValue: a.name, full: true },
                  { name: 'active', label: 'Activa', type: 'select', options: yesNo, defaultValue: String(a.active), required: true },
                  { name: 'requiresThirdParty', label: 'Exige tercero', type: 'select', options: yesNo, defaultValue: String(a.requiresThirdParty), required: true },
                ]} />,
              ] : []),
            ],
          }
        })} />
    </div>
  )
}
