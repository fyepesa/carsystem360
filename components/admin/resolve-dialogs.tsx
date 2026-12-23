import { ActionDialog } from '@/components/admin/action-dialog'

/** Aprueba o rechaza la solicitud de descuento de una cotización (Cotizaciones y bandeja de aprobaciones). */
export function ResolveDiscount({ id, number, asked, requester, reason }: { id: string; number: string; asked: number; requester: string; reason: string | null }) {
  return (
    <ActionDialog label="Resolver descuento" title={`Descuento de ${asked} % en ${number}`} description={`${requester}: ${reason ?? 'sin motivo'}. Se aplica a todas las líneas y no puede dejar el margen por debajo del mínimo.`} endpoint={`/api/cotizaciones/${id}/descuento`} method="PATCH" icon="check" size="sm" submitLabel="Guardar decisión"
      fields={[
        { name: 'decision', label: 'Decisión', type: 'select', required: true, options: [{ value: 'APROBAR', label: 'Aprobar' }, { value: 'RECHAZAR', label: 'Rechazar' }] },
        { name: 'descuento', label: 'Descuento que aprueba (%)', type: 'number', defaultValue: String(asked) },
        { name: 'nota', label: 'Nota para el asesor (obligatoria si rechaza)', type: 'textarea' },
      ]} />
  )
}

/** Justifica o autoriza el ajuste de una diferencia de conteo (Inventario y bandeja de aprobaciones). */
export function ResolveDifference({ id, sku, difference, warehouse, value }: { id: string; sku: string; difference: number; warehouse: string; value: number | null }) {
  const signed = `${difference > 0 ? '+' : ''}${difference}`
  return (
    <ActionDialog label="Resolver" title={`Resolver diferencia de ${sku}`}
      description={`Diferencia ${signed} u. en ${warehouse}${value !== null ? ` (≈ ${Math.round(Math.abs(value)).toLocaleString('es-CO')} COP a costo promedio)` : ''}. "Ajuste autorizado" aplica esa diferencia al stock de la bodega; "Justificada" la cierra sin tocar el stock.`}
      endpoint={`/api/inventario/conteo/${id}`} method="PATCH" fixed={{ action: 'resolver' }} icon="check" size="sm"
      fields={[
        { name: 'decision', label: 'Decisión', type: 'select', required: true, full: true, options: [
          { value: 'JUSTIFICADA', label: 'Justificada — no ajustar el stock' },
          { value: 'AJUSTE_AUTORIZADO', label: `Autorizar ajuste de ${signed} u.` },
        ] },
        { name: 'note', label: 'Justificación', type: 'textarea', required: true, full: true },
      ]}
      submitLabel="Confirmar decisión" />
  )
}
