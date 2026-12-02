import type { Metadata } from 'next'
import type { CountLineStatus, MovementType } from '@prisma/client'
import { requireStaff } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { hasPermission } from '@/lib/rbac'
import { formatDateTime, formatInt } from '@/lib/format'
import { MANUAL_MOVEMENTS } from '@/lib/catalogs'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, ModuleHeader, Pill, RoleActions, type PillTone } from '@/components/admin/module-ui'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Inventario' }

const LINE_STATUS: Record<CountLineStatus, { label: string; tone: PillTone }> = {
  SIN_DIFERENCIA: { label: 'Sin diferencia', tone: 'turquoise' },
  PENDIENTE_INVESTIGACION: { label: 'Pendiente de investigación', tone: 'orange' },
  EN_INVESTIGACION: { label: 'En investigación', tone: 'electric' },
  JUSTIFICADA: { label: 'Justificada (sin ajuste)', tone: 'navy' },
  AJUSTE_AUTORIZADO: { label: 'Ajuste autorizado', tone: 'turquoise' },
}
const MOVE_LABEL: Record<MovementType, string> = {
  SALDO_INICIAL: 'Saldo inicial', ENTRADA: 'Entrada', SALIDA: 'Salida', AJUSTE_POSITIVO: 'Ajuste +', AJUSTE_NEGATIVO: 'Ajuste −',
  RESERVA: 'Reserva', LIBERACION: 'Liberación', DEVOLUCION: 'Devolución',
}

async function load() {
  const [products, lines, movements] = await Promise.all([
    prisma.product.findMany({
      where: { deletedAt: null },
      orderBy: { sku: 'asc' },
      select: { id: true, sku: true, name: true, stockOnHand: true, stockReserved: true, minStock: true },
    }),
    prisma.inventoryCountLine.findMany({
      orderBy: [{ status: 'asc' }, { difference: 'asc' }],
      select: {
        id: true, systemQty: true, physicalQty: true, difference: true, status: true, resolutionNote: true,
        count: { select: { code: true } }, product: { select: { sku: true, name: true } },
      },
    }),
    prisma.inventoryMovement.findMany({
      orderBy: { createdAt: 'desc' },
      take: 15,
      select: {
        id: true, type: true, quantity: true, onHandAfter: true, reason: true, documentRef: true, createdAt: true,
        product: { select: { sku: true } }, user: { select: { name: true, email: true } },
      },
    }),
  ])
  return { products, lines, movements }
}

export default async function InventarioPage() {
  const user = await requireStaff('inventory.view', '/admin/inventario')
  const canMove = hasPermission(user.role, 'inventory.move')
  const canCount = hasPermission(user.role, 'inventory.count')
  const canApprove = hasPermission(user.role, 'inventory.adjust_approve')

  let data: Awaited<ReturnType<typeof load>> | null = null
  try {
    data = await load()
  } catch (e) {
    console.error('No se pudo cargar inventario', e)
  }

  const productOptions = (data?.products ?? []).map((p) => ({ value: p.id, label: `${p.sku} · ${p.name} (stock ${p.stockOnHand})` }))
  const totalSystem = (data?.lines ?? []).reduce((s, l) => s + l.systemQty, 0)
  const totalPhysical = (data?.lines ?? []).reduce((s, l) => s + l.physicalQty, 0)

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <ModuleHeader
        icon="Warehouse"
        title="Inventario"
        description="Existencias del sistema, movimientos y diferencias del conteo físico. El stock nunca se ajusta automáticamente."
        actions={
          canMove && productOptions.length > 0 ? (
            <ActionDialog
              label="Registrar movimiento"
              title="Registrar movimiento de inventario"
              description="Las salidas no pueden dejar el stock en negativo ni por debajo de lo reservado. Los ajustes solo se hacen desde una diferencia de conteo autorizada."
              endpoint="/api/inventario/movimientos"
              icon="package"
              fields={[
                { name: 'productId', label: 'Producto', type: 'select', required: true, options: productOptions, full: true },
                { name: 'type', label: 'Tipo de movimiento', type: 'select', required: true, options: [...MANUAL_MOVEMENTS] },
                { name: 'quantity', label: 'Cantidad (unidades)', type: 'number', required: true, min: 1 },
                { name: 'reason', label: 'Motivo', required: true, full: true, placeholder: 'Ej.: Recepción de compra al proveedor' },
                { name: 'documentRef', label: 'Documento de soporte', placeholder: 'Ej.: factura o remisión', full: true },
              ]}
              submitLabel="Registrar movimiento"
            />
          ) : undefined
        }
      />
      <RoleActions
        items={[
          { label: 'Consultar existencias', allowed: true },
          { label: 'Registrar entradas y salidas', allowed: canMove },
          { label: 'Investigar diferencias de conteo', allowed: canCount },
          { label: 'Autorizar ajustes o justificar diferencias', allowed: canApprove },
        ]}
      />

      {!data ? (
        <LoadError what="el inventario" />
      ) : (
        <>
          <DataTable
            title={`Existencias del sistema (${data.products.length} productos)`}
            subtitle="Stock registrado en el sistema. Disponible = stock − reservado."
            columns={['SKU', 'Producto', 'Stock', 'Reservado', 'Disponible', 'Mínimo', 'Estado']}
            rows={data.products.map((p) => {
              const available = p.stockOnHand - p.stockReserved
              const low = p.stockOnHand <= p.minStock
              return {
                key: p.id,
                cells: [
                  <span key="s" className="font-mono text-xs font-semibold">{p.sku}</span>,
                  <span key="n" className="font-medium">{p.name}</span>,
                  formatInt(p.stockOnHand),
                  formatInt(p.stockReserved),
                  <span key="a" className="font-semibold">{formatInt(available)}</span>,
                  formatInt(p.minStock),
                  <Pill key="e" tone={low ? 'orange' : 'turquoise'}>{low ? 'En o bajo mínimo' : 'Normal'}</Pill>,
                ],
              }
            })}
          />

          <DataTable
            title="Diferencias del conteo físico"
            subtitle={`Sistema ${formatInt(totalSystem)} u. · Físico ${formatInt(totalPhysical)} u. · Diferencia ${formatInt(totalPhysical - totalSystem)} u. Bodega investiga; Gerencia o Administrador deciden si se justifica o se ajusta.`}
            columns={['Producto', 'Sistema', 'Físico', 'Diferencia', 'Estado', 'Notas', 'Acción']}
            minWidth={980}
            empty="No hay líneas de conteo registradas."
            rows={data.lines.map((l) => {
              const st = LINE_STATUS[l.status]
              const open = l.status === 'PENDIENTE_INVESTIGACION' || l.status === 'EN_INVESTIGACION'
              return {
                key: l.id,
                cells: [
                  <div key="p"><p className="font-mono text-xs font-semibold">{l.product.sku}</p><p className="text-xs text-muted-foreground">{l.product.name} · {l.count.code}</p></div>,
                  formatInt(l.systemQty),
                  formatInt(l.physicalQty),
                  <span key="d" className={`font-semibold ${l.difference < 0 ? 'text-destructive' : l.difference > 0 ? 'text-turquoise' : ''}`}>{l.difference > 0 ? '+' : ''}{formatInt(l.difference)}</span>,
                  <Pill key="st" tone={st.tone}>{st.label}</Pill>,
                  <p key="nt" className="max-w-xs whitespace-pre-line text-xs text-muted-foreground">{l.resolutionNote ?? '—'}</p>,
                  <div key="ac" className="flex flex-col gap-1.5">
                    {canCount && l.status === 'PENDIENTE_INVESTIGACION' && (
                      <ActionDialog
                        label="Investigar"
                        title={`Investigar diferencia de ${l.product.sku}`}
                        description={`Sistema ${l.systemQty} u. vs. físico ${l.physicalQty} u. El stock no cambia en este paso.`}
                        endpoint={`/api/inventario/conteo/${l.id}`}
                        method="PATCH"
                        fixed={{ action: 'investigar' }}
                        icon="search"
                        variant="outline"
                        size="sm"
                        fields={[{ name: 'note', label: 'Hallazgos o pasos de la investigación', type: 'textarea', required: true, full: true }]}
                        submitLabel="Marcar en investigación"
                      />
                    )}
                    {canApprove && open && (
                      <ActionDialog
                        label="Resolver"
                        title={`Resolver diferencia de ${l.product.sku}`}
                        description={`Diferencia ${l.difference > 0 ? '+' : ''}${l.difference} u. "Ajuste autorizado" aplica esa diferencia al stock actual con un movimiento de ajuste; "Justificada" la cierra sin tocar el stock.`}
                        endpoint={`/api/inventario/conteo/${l.id}`}
                        method="PATCH"
                        fixed={{ action: 'resolver' }}
                        icon="check"
                        size="sm"
                        fields={[
                          { name: 'decision', label: 'Decisión', type: 'select', required: true, full: true, options: [
                            { value: 'JUSTIFICADA', label: 'Justificada — no ajustar el stock' },
                            { value: 'AJUSTE_AUTORIZADO', label: `Autorizar ajuste de ${l.difference > 0 ? '+' : ''}${l.difference} u.` },
                          ] },
                          { name: 'note', label: 'Justificación', type: 'textarea', required: true, full: true },
                        ]}
                        submitLabel="Confirmar decisión"
                      />
                    )}
                    {!(canCount && l.status === 'PENDIENTE_INVESTIGACION') && !(canApprove && open) && (
                      <span className="text-xs text-muted-foreground">{open ? 'Sin acción para su rol' : 'Cerrada'}</span>
                    )}
                  </div>,
                ],
              }
            })}
          />

          <DataTable
            title="Últimos movimientos"
            columns={['Fecha', 'SKU', 'Tipo', 'Cantidad', 'Stock después', 'Motivo', 'Usuario']}
            minWidth={900}
            rows={data.movements.map((m) => ({
              key: m.id,
              cells: [
                <span key="f" className="whitespace-nowrap text-xs">{formatDateTime(m.createdAt)}</span>,
                <span key="s" className="font-mono text-xs font-semibold">{m.product.sku}</span>,
                <Pill key="t" tone={m.type === 'SALIDA' || m.type === 'AJUSTE_NEGATIVO' ? 'orange' : m.type === 'SALDO_INICIAL' ? 'muted' : 'turquoise'}>{MOVE_LABEL[m.type]}</Pill>,
                formatInt(m.quantity),
                formatInt(m.onHandAfter),
                <div key="r" className="text-xs"><p>{m.reason}</p>{m.documentRef && <p className="text-muted-foreground">{m.documentRef}</p>}</div>,
                <span key="u" className="text-xs">{m.user?.name ?? (m.user ? m.user.email : 'Carga inicial')}</span>,
              ],
            }))}
          />
        </>
      )}
    </div>
  )
}
