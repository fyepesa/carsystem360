import { prisma } from '@/lib/db'
import { formatDate } from '@/lib/format'
import { ENTRY_TYPES, toNumber } from '@/lib/contabilidad/asientos'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill } from '@/components/admin/module-ui'
import { ENTRY_TONE, FilterForm, money } from '@/components/admin/contabilidad/ui'
import { EntryForm } from '@/components/admin/contabilidad/entry-form'
import { siigoConnector, alegraConnector } from '@/lib/integraciones/software-contable'
import { integrationEnv } from '@/lib/plataforma/tenancy'

export async function ComprobantesTab(props: Parameters<typeof renderComprobantesTab>[0]) {
  return renderComprobantesTab(props).catch((e: unknown) => {
    console.error('No se pudieron cargar los comprobantes', e)
    return <LoadError what="los comprobantes" />
  })
}

async function renderComprobantesTab({ canManage, tipo, q }: { canManage: boolean; tipo?: string; q?: string }) {
  const type = tipo && ENTRY_TYPES[tipo] ? tipo : undefined
  const search = q?.trim().slice(0, 60)
  const [entries, accounts, parents, thirdParties] = await Promise.all([
    prisma.journalEntry.findMany({
      where: { ...(type ? { type } : {}), ...(search ? { OR: [{ description: { contains: search, mode: 'insensitive' } }, { documentRef: { contains: search, mode: 'insensitive' } }] } : {}) },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 100,
      include: { lines: { include: { account: { select: { code: true, name: true } }, thirdParty: { select: { name: true, documentNumber: true } } } } },
    }),
    canManage ? prisma.ledgerAccount.findMany({ where: { active: true }, select: { code: true, name: true, requiresThirdParty: true }, orderBy: { code: 'asc' } }) : Promise.resolve([]),
    canManage ? prisma.ledgerAccount.findMany({ where: { parentCode: { not: null } }, select: { parentCode: true }, distinct: ['parentCode'] }) : Promise.resolve([]),
    canManage ? prisma.thirdParty.findMany({ where: { active: true }, select: { id: true, name: true, documentNumber: true }, orderBy: { name: 'asc' }, take: 1000 }) : Promise.resolve([]),
  ])
  const parentSet = new Set(parents.map((p) => p.parentCode))
  const leaves = accounts.filter((a) => !parentSet.has(a.code))
  const env = await integrationEnv()
  const connectors = [siigoConnector(env), alegraConnector(env)]
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <FilterForm vista="comprobantes" fields={[
          { name: 'tipo', label: 'Tipo', value: type ?? '', options: [{ value: '', label: 'Todos' }, ...Object.entries(ENTRY_TYPES).map(([k, v]) => ({ value: k, label: `${k} · ${v}` }))] },
          { name: 'q', label: 'Buscar', value: search, placeholder: 'Concepto o documento' },
        ]} submit="Filtrar" />
        {canManage && <EntryForm accounts={leaves.map((a) => ({ value: a.code, label: `${a.code} ${a.name}` }))} thirdParties={thirdParties.map((t) => ({ value: t.id, label: `${t.documentNumber} · ${t.name}` }))} needsThirdParty={leaves.filter((a) => a.requiresThirdParty).map((a) => a.code)} />}
      </div>
      <DataTable
        title={`Comprobantes (${entries.length}${entries.length === 100 ? '+' : ''})`}
        subtitle="Los automáticos salen de facturas, notas, pagos y cuentas por pagar. Abra el detalle para ver las líneas."
        columns={['Comprobante', 'Fecha', 'Concepto', 'Débitos', 'Créditos', 'Estado', ...(canManage ? ['Acciones'] : [])]}
        minWidth={1000}
        empty="No hay comprobantes con ese filtro."
        rows={entries.map((e) => ({
          key: e.id,
          cells: [
            <div key="n" className="space-y-1"><Pill tone={ENTRY_TONE[e.type] ?? 'muted'}>{e.type}-{e.number}</Pill><p className="text-xs text-muted-foreground">{ENTRY_TYPES[e.type] ?? e.type}</p></div>,
            <span key="d" className="whitespace-nowrap text-xs">{formatDate(e.date)}</span>,
            <details key="c" className="text-xs">
              <summary className="cursor-pointer">{e.description}{e.documentRef ? ` · ${e.documentRef}` : ''}</summary>
              <table className="mt-2 w-full">
                <tbody>
                  {e.lines.map((l) => (
                    <tr key={l.id} className="border-t border-border/40">
                      <td className="py-1 pr-2 font-mono">{l.account.code}</td>
                      <td className="py-1 pr-2">{l.account.name}{l.thirdParty ? <span className="block text-muted-foreground">{l.thirdParty.documentNumber} {l.thirdParty.name}</span> : null}{l.description ? <span className="block text-muted-foreground">{l.description}</span> : null}</td>
                      <td className="py-1 pr-2 text-right">{toNumber(l.debit) ? money(toNumber(l.debit)) : ''}</td>
                      <td className="py-1 text-right">{toNumber(l.credit) ? money(toNumber(l.credit)) : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1 text-muted-foreground">Registró {e.userName ?? 'Sistema'}{e.voidReason ? ` · Anulado: ${e.voidReason}` : ''}</p>
            </details>,
            <span key="db" className="whitespace-nowrap text-xs">{money(toNumber(e.totalDebit))}</span>,
            <span key="cr" className="whitespace-nowrap text-xs">{money(toNumber(e.totalCredit))}</span>,
            <Pill key="s" tone={e.status === 'ANULADO' ? 'red' : 'turquoise'}>{e.status === 'ANULADO' ? 'Anulado' : 'Contabilizado'}</Pill>,
            ...(canManage
              ? [<div key="a" className="flex flex-wrap gap-2">
                  {['CC', 'SI'].includes(e.type) && e.status !== 'ANULADO' && (
                    <ActionDialog label="Anular" title={`Anular ${e.type}-${e.number}`} description="El comprobante queda visible como anulado y deja de sumar en los informes." endpoint={`/api/contabilidad/comprobantes/${e.id}/anular`} icon="power" variant="outline" size="sm" submitLabel="Anular" fields={[{ name: 'reason', label: 'Motivo', type: 'textarea', required: true }]} />
                  )}
                  {e.status !== 'ANULADO' && connectors.map((c) => (
                    <ActionDialog key={c.id} label={c.label} title={`Enviar ${e.type}-${e.number} a ${c.label}`} description={c.configured ? `Se registrará el comprobante en ${c.label}.` : `${c.label} no tiene credenciales: la carga queda preparada en el registro de integraciones, sin enviarse.`} endpoint="/api/contabilidad/integraciones" fixed={{ action: 'enviar', connector: c.id, entryId: e.id }} icon="send" variant="ghost" size="sm" submitLabel={c.configured ? 'Enviar' : 'Preparar'} fields={[]} />
                  ))}
                </div>]
              : []),
          ],
        }))}
      />
    </div>
  )
}
