import { prisma } from '@/lib/db'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill } from '@/components/admin/module-ui'
import { FilterForm } from '@/components/admin/contabilidad/ui'
import { thirdPartyFormFields } from '@/components/admin/contabilidad/tercero-fields'

export async function TercerosTab(props: Parameters<typeof renderTercerosTab>[0]) {
  return renderTercerosTab(props).catch((e: unknown) => {
    console.error('No se pudieron cargar los terceros', e)
    return <LoadError what="los terceros" />
  })
}

async function renderTercerosTab({ canManage, q }: { canManage: boolean; q?: string }) {
  const search = q?.trim().slice(0, 60)
  const list = await prisma.thirdParty.findMany({
    where: search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { documentNumber: { contains: search } }] } : {},
    orderBy: { name: 'asc' },
    take: 300,
    include: { customer: { select: { code: true } }, supplier: { select: { name: true } } },
  })
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <FilterForm vista="terceros" fields={[{ name: 'q', label: 'Nombre o documento', value: search }]} submit="Buscar" />
        {canManage && <ActionDialog label="Tercero" title="Nuevo tercero" description="El NIT se valida con su dígito de verificación. Los clientes y proveedores se crean solos al facturar o registrar su cuenta por pagar." endpoint="/api/contabilidad/terceros" fields={thirdPartyFormFields()} />}
      </div>
      <DataTable title={`Terceros (${list.length})`} columns={['Documento', 'Nombre', 'Perfil tributario', 'Vínculo', ...(canManage ? ['Acciones'] : [])]} minWidth={960} empty="Aún no hay terceros. Se crean al facturar, al registrar cuentas por pagar o desde aquí."
        rows={list.map((t) => ({
          key: t.id,
          cells: [
            <span key="d" className="whitespace-nowrap font-mono text-xs">{t.documentType} {t.documentNumber}{t.dv ? `-${t.dv}` : ''}</span>,
            <div key="n" className="text-xs"><p className="font-medium">{t.name}</p><p className="text-muted-foreground">{[t.email, t.city].filter(Boolean).join(' · ')}</p></div>,
            <div key="p" className="flex flex-wrap gap-1">
              <Pill tone="muted">{t.personType === 'NATURAL' ? 'Natural' : 'Jurídica'}</Pill>
              <Pill tone={t.vatRegime === 'RESPONSABLE_IVA' ? 'navy' : 'muted'}>{t.vatRegime === 'RESPONSABLE_IVA' ? 'Resp. IVA' : 'No resp. IVA'}</Pill>
              {!t.isDeclarant && <Pill tone="orange">No declarante</Pill>}
              {t.isWithholdingAgent && <Pill tone="electric">Agente retención</Pill>}
              {t.isSelfWithholder && <Pill tone="electric">Autorretenedor</Pill>}
              {t.isLargeTaxpayer && <Pill tone="electric">Gran contribuyente</Pill>}
              {t.isSimpleRegime && <Pill tone="turquoise">Régimen simple</Pill>}
            </div>,
            <span key="v" className="text-xs">{[t.customer ? `Cliente ${t.customer.code}` : '', t.supplier ? `Proveedor ${t.supplier.name}` : ''].filter(Boolean).join(' · ') || t.roles || '—'}</span>,
            ...(canManage ? [<ActionDialog key="a" label="Editar" title={`Editar ${t.name}`} endpoint={`/api/contabilidad/terceros/${t.id}`} method="PATCH" icon="check" variant="outline" size="sm" fields={thirdPartyFormFields(t)} />] : []),
          ],
        }))} />
    </div>
  )
}
