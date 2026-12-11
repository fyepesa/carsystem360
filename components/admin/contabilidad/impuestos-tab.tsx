import { prisma } from '@/lib/db'
import { formatCOP } from '@/lib/format'
import { getConfig } from '@/lib/contabilidad/config'
import { toNumber } from '@/lib/contabilidad/asientos'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill } from '@/components/admin/module-ui'
import { Note } from '@/components/admin/contabilidad/ui'

const KIND: Record<string, string> = { IVA: 'IVA', RETEFUENTE: 'Retención en la fuente', RETEIVA: 'ReteIVA', RETEICA: 'ReteICA' }

export async function ImpuestosTab(props: Parameters<typeof renderImpuestosTab>[0]) {
  return renderImpuestosTab(props).catch((e: unknown) => {
    console.error('No se pudieron cargar los impuestos', e)
    return <LoadError what="los impuestos" />
  })
}

async function renderImpuestosTab({ canManage }: { canManage: boolean }) {
  const [rules, cfg] = await Promise.all([prisma.taxRule.findMany({ orderBy: [{ kind: 'asc' }, { code: 'asc' }] }), getConfig()])
  const yesNo = [{ value: 'true', label: 'Sí' }, { value: 'false', label: 'No' }]
  return (
    <div className="space-y-4">
      <Note>
        UVT vigente: <b>{formatCOP(cfg.uvt)}</b> (cámbiela en Parametrización cuando la DIAN fije la del nuevo año). Las tarifas iniciales siguen el Decreto 572 de 2025, que volvió a regir el
        1 de julio de 2026 tras la suspensión provisional entre el 8 de mayo y el 30 de junio; el proceso de nulidad sigue abierto en el Consejo de Estado. Revíselas con su contador: el sistema
        aplica lo que esté aquí.
      </Note>
      <DataTable title="Impuestos y retenciones" subtitle="Se aplican al registrar facturas de proveedores. Las retenciones que nos practican los clientes se registran en la factura de venta." columns={['Código', 'Impuesto', 'Concepto', 'Tarifa', 'Base mínima', 'Cuenta', 'Estado', ...(canManage ? ['Acciones'] : [])]} minWidth={1100}
        rows={rules.map((r) => ({
          key: r.id,
          cells: [
            <span key="c" className="font-mono text-xs">{r.code}</span>,
            <div key="n" className="text-xs"><p className="font-medium">{r.name}</p><p className="text-muted-foreground">{KIND[r.kind] ?? r.kind} · {r.legalRef}</p></div>,
            <span key="k" className="text-xs">{r.concept}</span>,
            <span key="t" className="whitespace-nowrap text-xs">{toNumber(r.rate)} %{r.rateNonDeclarant != null ? ` · no declarante ${toNumber(r.rateNonDeclarant)} %` : ''}</span>,
            <span key="b" className="whitespace-nowrap text-xs">{toNumber(r.baseUvt) > 0 ? `${toNumber(r.baseUvt)} UVT (${formatCOP(toNumber(r.baseUvt) * cfg.uvt)})` : 'Sin base mínima'}</span>,
            <span key="a" className="font-mono text-xs">{r.accountCode}</span>,
            <Pill key="s" tone={r.active ? 'turquoise' : 'muted'}>{r.active ? 'Activo' : 'Inactivo'}</Pill>,
            ...(canManage ? [<ActionDialog key="e" label="Editar" title={`Editar ${r.name}`} endpoint={`/api/contabilidad/impuestos/${r.id}`} method="PATCH" icon="check" variant="outline" size="sm" fields={[
              { name: 'rate', label: 'Tarifa (%)', type: 'number', defaultValue: String(toNumber(r.rate)), required: true, hint: r.kind === 'RETEICA' ? 'ReteICA: tarifa por mil ÷ 10 (p. ej. 9,66 ‰ = 0,966 %).' : undefined },
              { name: 'rateNonDeclarant', label: 'Tarifa no declarantes (%)', type: 'number', defaultValue: r.rateNonDeclarant != null ? String(toNumber(r.rateNonDeclarant)) : '' },
              { name: 'baseUvt', label: 'Base mínima (UVT)', type: 'number', defaultValue: String(toNumber(r.baseUvt)) },
              { name: 'accountCode', label: 'Cuenta', defaultValue: r.accountCode },
              { name: 'active', label: 'Activo', type: 'select', options: yesNo, defaultValue: String(r.active), required: true },
              { name: 'legalRef', label: 'Norma', defaultValue: r.legalRef ?? '', full: true },
            ]} />] : []),
          ],
        }))} />
    </div>
  )
}
