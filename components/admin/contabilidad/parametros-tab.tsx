import { prisma } from '@/lib/db'
import { formatCOP, formatDateTime } from '@/lib/format'
import { CUENTA_LABELS, CUENTAS_DEFAULT, alegraOptions, getConfig, type CuentaClave } from '@/lib/contabilidad/config'
import { alegraConnector, siigoConnector } from '@/lib/integraciones/software-contable'
import { integrationEnv } from '@/lib/plataforma/tenancy'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill } from '@/components/admin/module-ui'
import { Note } from '@/components/admin/contabilidad/ui'

export async function ParametrosTab(props: Parameters<typeof renderParametrosTab>[0]) {
  return renderParametrosTab(props).catch((e: unknown) => {
    console.error('No se pudo cargar la parametrización', e)
    return <LoadError what="la parametrización" />
  })
}

async function renderParametrosTab({ canManage }: { canManage: boolean }) {
  const [cfg, alegra, events] = await Promise.all([
    getConfig(), alegraOptions(),
    prisma.integrationEvent.findMany({ where: { provider: { in: ['siigo', 'alegra'] } }, orderBy: { createdAt: 'desc' }, take: 15 }),
  ])
  const keys = Object.keys(CUENTAS_DEFAULT) as CuentaClave[]
  const cuentas = await integrationEnv()
  const connectors = [
    { c: siigoConnector(cuentas), env: 'SIIGO_USERNAME, SIIGO_ACCESS_KEY, SIIGO_PARTNER_ID y SIIGO_JOURNAL_DOCUMENT_ID (id del tipo de comprobante contable en Siigo)' },
    { c: alegraConnector(cuentas), env: 'ALEGRA_USER y ALEGRA_TOKEN (Configuración › Integración manual con API en Alegra), más el mapeo de cuentas de abajo' },
  ]
  return (
    <div className="space-y-6">
      <section className="surface-card space-y-2 p-5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Parámetros generales</h2>
          {canManage && (
            <ActionDialog label="Editar" title="Parámetros generales" endpoint="/api/contabilidad/configuracion" method="PATCH" fixed={{ section: 'general' }} icon="check" variant="outline" size="sm" fields={[
              { name: 'fechaInicio', label: 'Contabilizar pagos desde', type: 'date', required: true, defaultValue: cfg.fechaInicio, hint: 'Los pagos anteriores no se contabilizan (registre sus saldos con un comprobante de saldos iniciales).' },
              { name: 'uvt', label: 'Valor de la UVT', type: 'number', required: true, defaultValue: String(cfg.uvt), hint: '2026: $52.374 (Resolución DIAN 000238 de 2025).' },
              { name: 'diasCreditoProveedor', label: 'Plazo por defecto a proveedores (días)', type: 'number', required: true, defaultValue: String(cfg.diasCreditoProveedor) },
            ]} />
          )}
        </div>
        <p>Contabilización automática desde el <b>{cfg.fechaInicio}</b> · UVT {formatCOP(cfg.uvt)} · plazo a proveedores {cfg.diasCreditoProveedor} días.</p>
      </section>

      <section className="surface-card space-y-3 p-5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Cuentas de los asientos automáticos</h2>
          {canManage && (
            <ActionDialog label="Editar cuentas" title="Cuentas de los asientos automáticos" description="Solo cuentas que reciben movimiento (sin subcuentas). Si crea auxiliares, apunte aquí al auxiliar." endpoint="/api/contabilidad/configuracion" method="PATCH" fixed={{ section: 'cuentas' }} icon="check" variant="outline" size="sm"
              fields={keys.map((k) => ({ name: k, label: CUENTA_LABELS[k], defaultValue: cfg.cuentas[k], required: true }))} />
          )}
        </div>
        <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
          {keys.map((k) => <p key={k} className="flex justify-between gap-2"><span className="text-muted-foreground">{CUENTA_LABELS[k]}</span><span className="font-mono">{cfg.cuentas[k]}</span></p>)}
        </div>
      </section>

      <section className="surface-card space-y-3 p-5 text-sm">
        <h2 className="text-base font-semibold">Integración con software contable</h2>
        <p className="text-muted-foreground">CarSystem360 es la contabilidad principal. Si la empresa decide llevar los libros oficiales en Siigo o Alegra, cada comprobante se envía desde Comprobantes con el botón del software. Sin credenciales la carga queda «preparada» en el registro para revisarla antes de conectar.</p>
        {connectors.map(({ c, env }) => (
          <p key={c.id}><Pill tone={c.configured ? 'turquoise' : 'muted'}>{c.label}: {c.configured ? 'conectado' : 'sin credenciales'}</Pill> <span className="text-xs text-muted-foreground">Variables en Vercel: {env}.</span></p>
        ))}
        {canManage && (
          <ActionDialog label="Mapeo de Alegra" title="Mapeo de cuentas PUC → Alegra" description="Alegra identifica cada cuenta con un id interno. Escriba una línea por cuenta: código PUC = id en Alegra." endpoint="/api/contabilidad/integraciones" fixed={{ action: 'mapeo_alegra' }} icon="check" variant="outline" size="sm" fields={[
            { name: 'mapping', label: 'Cuentas', type: 'textarea', defaultValue: Object.entries(alegra.accountMap).map(([k, v]) => `${k}=${v}`).join('\n'), placeholder: '130505=5\n4135=63' },
            { name: 'numberTemplateId', label: 'Id de la numeración de comprobantes en Alegra (opcional)', type: 'number', defaultValue: alegra.numberTemplateId ? String(alegra.numberTemplateId) : '' },
          ]} />
        )}
      </section>
      <DataTable title="Registro de integraciones" columns={['Fecha', 'Destino', 'Comprobante', 'Resultado', 'Mensaje']} minWidth={800} empty="Sin envíos a software contable."
        rows={events.map((ev) => ({ key: ev.id, cells: [
          <span key="f" className="whitespace-nowrap text-xs">{formatDateTime(ev.createdAt)}</span>, <span key="p" className="text-xs">{ev.provider}</span>, <span key="r" className="font-mono text-xs">{ev.reference}</span>,
          <Pill key="s" tone={ev.status === 'ENVIADO' ? 'turquoise' : ev.status === 'PREPARADO' ? 'orange' : 'red'}>{ev.status}</Pill>,
          <span key="m" className="text-xs">{String((ev.payload as { message?: string } | null)?.message ?? '')}</span>,
        ] }))} />
      <Note>Las credenciales de Siigo, Alegra y del proveedor de factura electrónica se guardan solo como variables de entorno en Vercel. No las escriba en el chat ni en la base de datos.</Note>
    </div>
  )
}
