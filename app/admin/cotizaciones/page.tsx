import type { Metadata } from 'next'
import { requireStaff } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { can } from '@/lib/rbac'
import { formatCOP, formatDate } from '@/lib/format'
import { customerOptions, quoteScope } from '@/lib/scope'
import { DISCOUNT_PREFIX, OPEN_QUOTE_STATUS, QUOTE_FILTERS, quoteFilter } from '@/lib/filtros'
import { discountFromTitle, followUpUsers } from '@/lib/seguimiento'
import { LOSS_REASONS, QUOTATION_CHANNELS, QUOTATION_STATUS_OPTIONS, opts } from '@/lib/catalogs'
import { ActionDialog } from '@/components/admin/action-dialog'
import { followUpFields } from '@/components/admin/clientes/campos'
import { DetailDialog } from '@/components/admin/detail-dialog'
import { FilterBar } from '@/components/admin/filter-bar'
import { LineItemsDialog } from '@/components/admin/line-items-dialog'
import { DataTable, LoadError, ModuleHeader, Pill, RoleActions } from '@/components/admin/module-ui'
import type { PillTone } from '@/components/admin/module-ui'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Cotizaciones' }

const STATUS: Record<string, { label: string; tone: PillTone }> = {
  NUEVA: { label: 'Nueva', tone: 'muted' },
  EN_REVISION: { label: 'En revisión', tone: 'electric' },
  PENDIENTE_INFO: { label: 'Pendiente info', tone: 'orange' },
  COTIZADA: { label: 'Cotizada', tone: 'electric' },
  ENVIADA: { label: 'Enviada', tone: 'electric' },
  EN_SEGUIMIENTO: { label: 'En seguimiento', tone: 'navy' },
  ACEPTADA: { label: 'Aceptada', tone: 'turquoise' },
  RECHAZADA: { label: 'Rechazada', tone: 'red' },
  VENCIDA: { label: 'Vencida', tone: 'red' },
  CONVERTIDA: { label: 'Convertida', tone: 'turquoise' },
}

export default async function CotizacionesPage({ searchParams }: { searchParams: Promise<{ filtro?: string }> }) {
  const user = await requireStaff('quotes.view', '/admin/cotizaciones')
  const filter = quoteFilter((await searchParams).filtro)
  const canCreate = can(user, 'quotes.create')
  const canEdit = can(user, 'quotes.edit')
  const canConvert = can(user, 'quotes.convert')
  const seeAll = can(user, 'quotes.view_all')
  const canApprove = can(user, 'quotes.approve_discount')
  const canFollow = can(user, 'crm.edit')
  const canAssign = can(user, 'tasks.assign')
  const canReassign = canEdit && seeAll
  const scoped = user.role === 'ASESOR' && !seeAll

  let rows: Awaited<ReturnType<typeof load>> = []
  let productList: { id: string; sku: string; name: string; price: number }[] = []
  let customerOpts: { value: string; label: string }[] = []
  let team: Awaited<ReturnType<typeof followUpUsers>> = []
  let failed = false

  async function load() {
    return prisma.quotation.findMany({
      // El asesor ve las suyas y las automáticas que aún no tienen asesor (para poder cerrarlas).
      where: { AND: [quoteScope(user), filter ? QUOTE_FILTERS[filter].where(new Date()) : {}] },
      orderBy: [{ date: 'desc' }, { number: 'desc' }],
      take: 300,
      select: {
        id: true, number: true, date: true, status: true, advisorCode: true, total: true, channel: true, sourceFile: true, lossReason: true, isHistorical: true, advisor: { select: { label: true, user: { select: { id: true, name: true } } } },
        tasks: { where: { status: 'PENDIENTE', title: { startsWith: DISCOUNT_PREFIX } }, take: 1, select: { title: true, description: true, createdBy: { select: { name: true } } } },
        customer: { select: { code: true, name: true } }, order: { select: { number: true } }, _count: { select: { items: true } },
      },
    })
  }
  try {
    const [r, prods, custs, t] = await Promise.all([
      load(),
      prisma.product.findMany({ where: { deletedAt: null, active: true }, orderBy: { name: 'asc' }, select: { id: true, sku: true, name: true, price: true } }),
      customerOptions(user),
      canReassign || canAssign ? followUpUsers() : [],
    ])
    rows = r
    productList = prods.map((p) => ({ id: p.id, sku: p.sku, name: p.name, price: Number(p.price) }))
    customerOpts = custs
    team = t
  } catch (e) {
    console.error('No se pudieron cargar las cotizaciones', e)
    failed = true
  }
  const teamOpts = team.map((u) => ({ value: u.id, label: u.name }))
  const advisorOpts = team.flatMap((u) => (u.employeeCode ? [{ value: u.employeeCode, label: u.name }] : []))

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <ModuleHeader
        icon="FileText"
        title="Cotizaciones"
        description={scoped ? 'Sus cotizaciones. Cree, actualice el estado y convierta las aceptadas en pedidos.' : 'Cotizaciones de la empresa. Cree, actualice el estado y convierta las aceptadas en pedidos.'}
        actions={
          canCreate ? (
            <LineItemsDialog
              label="Nueva cotización"
              title="Nueva cotización"
              description="El número se asigna automáticamente. El IVA se calcula con la tarifa de cada producto."
              endpoint="/api/cotizaciones"
              products={productList}
              headerFields={[
                { name: 'customerId', label: 'Cliente', type: 'select', options: [{ value: '', label: 'Sin cliente / mostrador' }, ...customerOpts] },
                { name: 'channel', label: 'Canal', type: 'select', required: true, options: opts(QUOTATION_CHANNELS) },
                { name: 'validUntil', label: 'Válida hasta', type: 'date' },
                { name: 'vehicleText', label: 'Vehículo', placeholder: 'Marca, modelo, año' },
                { name: 'requestText', label: 'Solicitud del cliente', type: 'textarea' },
                { name: 'notes', label: 'Notas internas', type: 'textarea' },
              ]}
              submitLabel="Crear cotización"
            />
          ) : undefined
        }
      />
      <RoleActions items={[
        { label: 'Consultar', allowed: true },
        { label: 'Crear', allowed: canCreate },
        { label: 'Cambiar estado', allowed: canEdit },
        { label: 'Convertir en pedido', allowed: canConvert },
        { label: 'Aprobar descuentos', allowed: canApprove },
        { label: 'Reasignar', allowed: canReassign },
      ]} />
      <FilterBar base="/admin/cotizaciones" options={QUOTE_FILTERS} active={filter} />
      {failed ? (
        <LoadError what="las cotizaciones" />
      ) : (
        <DataTable
          title={`${filter ? `Cotizaciones · ${QUOTE_FILTERS[filter].label}` : 'Cotizaciones'} (${rows.length})`}
          columns={['Número', 'Fecha', 'Cliente', 'Canal', 'Estado', 'Total', 'Acciones']}
          minWidth={1080}
          empty={filter ? 'No hay cotizaciones con este filtro.' : 'No hay cotizaciones.'}
          rows={rows.map((q) => {
            const st = STATUS[q.status] ?? { label: q.status, tone: 'muted' as PillTone }
            const open = !q.isHistorical && (OPEN_QUOTE_STATUS as readonly string[]).includes(q.status)
            const request = open ? q.tasks[0] : undefined
            const asked = request ? discountFromTitle(request.title) : null
            return {
              key: q.id,
              cells: [
                <div key="n"><span className="font-mono text-xs font-semibold">{q.number}</span><p className="text-xs text-muted-foreground">{q._count.items} línea(s)</p></div>,
                <span key="d" className="whitespace-nowrap text-xs">{formatDate(q.date)}</span>,
                <span key="c" className="text-xs">{q.customer ? `${q.customer.code} · ${q.customer.name}` : 'Mostrador'}{seeAll && <span className="block text-muted-foreground">Asesor: {q.advisor?.user?.name ?? q.advisor?.label ?? 'sin asignar'}</span>}</span>,
                <span key="ch" className="text-xs">{q.channel}</span>,
                <div key="s" className="space-y-1"><Pill tone={st.tone}>{st.label}</Pill>{q.order && <p className="text-xs text-muted-foreground">Pedido {q.order.number}</p>}{q.lossReason && <p className="text-xs text-muted-foreground">Motivo: {q.lossReason}</p>}{asked && <Pill tone="orange">{`Pide ${asked} % de descuento`}</Pill>}{q.sourceFile === 'auto' && <Pill tone="electric">Automática</Pill>}</div>,
                <span key="t" className="whitespace-nowrap text-xs font-semibold">{formatCOP(Number(q.total))}</span>,
                <div key="a" className="flex min-w-[18rem] flex-wrap gap-2">
                  <DetailDialog title={`Cotización ${q.number}`} endpoint={`/api/cotizaciones/${q.id}`} />
                  {canEdit && q.status !== 'CONVERTIDA' && (
                    <ActionDialog label="Estado" title={`Cambiar estado de ${q.number}`} endpoint={`/api/cotizaciones/${q.id}`} method="PATCH" icon="check" variant="outline" size="sm" submitLabel="Guardar"
                      fields={[{ name: 'status', label: 'Nuevo estado', type: 'select', required: true, options: [...QUOTATION_STATUS_OPTIONS], defaultValue: q.status }, { name: 'note', label: 'Nota', type: 'textarea' }]} />
                  )}
                  {canEdit && !['CONVERTIDA', 'RECHAZADA', 'VENCIDA'].includes(q.status) && (
                    <ActionDialog label="Cerrar" title={`Cerrar ${q.number}`} description="Ganada: genera el pedido y reserva el stock (bajan las existencias disponibles). Perdida: el motivo es obligatorio." endpoint={`/api/cotizaciones/${q.id}/cerrar`} icon="check" size="sm" submitLabel="Cerrar cotización"
                      fields={[
                        { name: 'resultado', label: 'Resultado', type: 'select', required: true, options: [{ value: 'GANADA', label: 'Ganada (venta)' }, { value: 'PERDIDA', label: 'Perdida' }] },
                        { name: 'motivo', label: 'Motivo de pérdida (obligatorio si se perdió)', type: 'select', options: opts(LOSS_REASONS), placeholder: 'Seleccione…' },
                        { name: 'nota', label: 'Nota', type: 'textarea' },
                      ]} />
                  )}
                  {canApprove && asked && (
                    <ActionDialog label="Resolver descuento" title={`Descuento de ${asked} % en ${q.number}`} description={`${request?.createdBy?.name ?? 'El asesor'}: ${request?.description ?? 'sin motivo'}. Se aplica a todas las líneas y no puede dejar el margen por debajo del mínimo.`} endpoint={`/api/cotizaciones/${q.id}/descuento`} method="PATCH" icon="check" size="sm" submitLabel="Guardar decisión"
                      fields={[
                        { name: 'decision', label: 'Decisión', type: 'select', required: true, options: [{ value: 'APROBAR', label: 'Aprobar' }, { value: 'RECHAZAR', label: 'Rechazar' }] },
                        { name: 'descuento', label: 'Descuento que aprueba (%)', type: 'number', defaultValue: String(asked) },
                        { name: 'nota', label: 'Nota para el asesor (obligatoria si rechaza)', type: 'textarea' },
                      ]} />
                  )}
                  {canEdit && open && !asked && (seeAll || q.advisorCode) && (
                    <ActionDialog label={canApprove ? 'Descuento' : 'Pedir descuento'} title={`${canApprove ? 'Aplicar' : 'Pedir'} descuento en ${q.number}`} description={canApprove ? 'Se aplica a todas las líneas y no puede dejar el margen por debajo del mínimo.' : 'Coordinación o Gerencia lo aprueba o lo rechaza, y usted recibe el aviso.'} endpoint={`/api/cotizaciones/${q.id}/descuento`} variant="outline" size="sm" submitLabel={canApprove ? 'Aplicar descuento' : 'Enviar solicitud'}
                      fields={[{ name: 'descuento', label: 'Descuento (%)', type: 'number', required: true }, { name: 'motivo', label: 'Motivo', type: 'textarea', required: true, placeholder: 'Ej.: compra por volumen, iguala oferta de la competencia' }]} />
                  )}
                  {canFollow && open && q.customer && (
                    <ActionDialog label="Seguimiento" title={`Programar seguimiento de ${q.number}`} endpoint="/api/crm/tareas" fixed={{ quotationId: q.id }} variant="outline" size="sm" submitLabel="Programar"
                      fields={followUpFields({ title: `Llamar por la cotización ${q.number}`, users: canAssign ? teamOpts : undefined, assignee: q.advisor?.user?.id })} />
                  )}
                  {canReassign && open && (
                    <ActionDialog label="Reasignar" title={`Reasignar ${q.number}`} description="Pasa la cotización y sus seguimientos pendientes a otro asesor, que recibe el aviso." endpoint={`/api/cotizaciones/${q.id}/asesor`} method="PATCH" icon="send" variant="outline" size="sm" submitLabel="Reasignar"
                      fields={[{ name: 'asesor', label: 'Nuevo asesor', type: 'select', required: true, options: advisorOpts }, { name: 'nota', label: 'Nota para el asesor', type: 'textarea' }]} />
                  )}
                  {canConvert && q.status === 'ACEPTADA' && !q.order && (
                    <ActionDialog label="Convertir" title={`Convertir ${q.number} en pedido`} description="Se creará un pedido confirmado y se reservará el stock de cada producto." endpoint={`/api/cotizaciones/${q.id}/convertir`} icon="check" size="sm" submitLabel="Convertir en pedido" fields={[]} />
                  )}
                </div>,
              ],
            }
          })}
        />
      )}
    </div>
  )
}
