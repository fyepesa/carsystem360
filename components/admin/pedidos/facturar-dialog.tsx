import { ActionDialog } from '@/components/admin/action-dialog'
import { quickThirdPartyFields } from '@/components/admin/contabilidad/tercero-fields'
import { PAYMENT_METHODS, opts } from '@/lib/catalogs'

/** Botón «Facturar» de un pedido: forma de pago y, si el cliente no tiene documento, sus datos tributarios. */
export function FacturarDialog({ orderId, number, customerName, hasThirdParty }: { orderId: string; number: string; customerName: string | null; hasThirdParty: boolean }) {
  return (
    <ActionDialog
      label="Facturar"
      title={`Factura electrónica del pedido ${number}`}
      description={hasThirdParty
        ? 'Se numera con la resolución DIAN vigente, se envía al proveedor de factura electrónica y se contabiliza.'
        : `${customerName ?? 'El cliente'} no tiene documento registrado. Escríbalo para facturarle con su NIT o cédula; si lo deja vacío, la factura sale a consumidor final (222222222222).`}
      endpoint={`/api/facturacion/pedidos/${orderId}`}
      icon="send"
      variant="outline"
      size="sm"
      submitLabel="Emitir factura"
      fields={[
        { name: 'paymentForm', label: 'Forma de pago', type: 'select', required: true, defaultValue: 'CONTADO', options: [{ value: 'CONTADO', label: 'Contado' }, { value: 'CREDITO', label: 'Crédito' }] },
        { name: 'dueDays', label: 'Plazo (días, si es crédito)', type: 'number', defaultValue: '30' },
        { name: 'paymentMeans', label: 'Medio de pago', type: 'select', options: opts(PAYMENT_METHODS) },
        ...(hasThirdParty ? [] : quickThirdPartyFields(customerName ?? undefined)),
      ]}
    />
  )
}
