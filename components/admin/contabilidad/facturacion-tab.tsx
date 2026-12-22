import { prisma } from '@/lib/db'
import { formatDate, formatDateTime, formatInt } from '@/lib/format'
import { getEmpresa } from '@/lib/contabilidad/config'
import { resolutionStatus } from '@/lib/contabilidad/reglas'
import { providerStatus } from '@/lib/integraciones/factura-electronica'
import { integrationEnv } from '@/lib/plataforma/tenancy'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill } from '@/components/admin/module-ui'
import { Note } from '@/components/admin/contabilidad/ui'

const yesNo = [{ value: 'true', label: 'Sí' }, { value: 'false', label: 'No' }]

export async function FacturacionTab(props: Parameters<typeof renderFacturacionTab>[0]) {
  return renderFacturacionTab(props).catch((err: unknown) => {
    console.error('No se pudo cargar la facturación electrónica', err)
    return <LoadError what="la facturación electrónica" />
  })
}

async function renderFacturacionTab({ canManage }: { canManage: boolean }) {
  const [{ data: e, configured }, resolutions, events, counts] = await Promise.all([
    getEmpresa(),
    prisma.invoiceResolution.findMany({ orderBy: { createdAt: 'desc' } }),
    prisma.integrationEvent.findMany({ where: { provider: { startsWith: 'factura-electronica' } }, orderBy: { createdAt: 'desc' }, take: 15 }),
    prisma.salesInvoice.groupBy({ by: ['status'], _count: { _all: true } }),
  ])
  const prov = providerStatus(await integrationEnv())
  const now = new Date()
  return (
    <div className="space-y-6">
      <section className="surface-card space-y-2 p-5 text-sm">
        <h2 className="text-base font-semibold">Proveedor de factura electrónica</h2>
        <p>Modo actual: <Pill tone={prov.live ? 'turquoise' : 'orange'}>{prov.label}</Pill></p>
        {prov.misconfigured && <p className="text-destructive">{prov.misconfigured}</p>}
        <p className="text-muted-foreground">
          CarSystem360 numera con la resolución DIAN, arma el documento (emisor, adquiriente, líneas, IVA, totales y referencia de las notas), calcula el CUFE con SHA-384 según
          el anexo técnico de la Resolución 000165 de 2023 y lo entrega al proveedor. La firma digital del XML UBL 2.1 y la transmisión a la DIAN las hace un proveedor tecnológico
          autorizado. Para activarlo, en Vercel defina <code>EINVOICE_PROVIDER=http</code>, <code>EINVOICE_API_URL</code> y <code>EINVOICE_API_TOKEN</code> (nunca en el código ni en el chat)
          y ajuste el mapeo de respuesta en <code>lib/integraciones/factura-electronica.ts</code> al contrato de ese proveedor.
        </p>
        <p className="text-muted-foreground">Documentos: {counts.map((c) => `${c.status.toLowerCase()} ${formatInt(c._count._all)}`).join(' · ') || 'ninguno aún'}.</p>
      </section>

      <section className="surface-card space-y-3 p-5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Emisor (datos del RUT)</h2>
          {canManage && (
            <ActionDialog label="Editar emisor" title="Datos del emisor" description="Son los datos que la DIAN valida en cada factura. El NIT se valida con su dígito de verificación." endpoint="/api/contabilidad/configuracion" method="PATCH" fixed={{ section: 'empresa' }} icon="check" variant="outline" size="sm" fields={[
              { name: 'razonSocial', label: 'Razón social', required: true, defaultValue: configured ? e.razonSocial : '', full: true },
              { name: 'nit', label: 'NIT (sin DV)', required: true, defaultValue: configured ? e.nit : '' },
              { name: 'dv', label: 'Dígito de verificación', required: true, defaultValue: configured ? e.dv : '' },
              { name: 'personType', label: 'Tipo de persona', type: 'select', required: true, defaultValue: e.personType, options: [{ value: 'JURIDICA', label: 'Jurídica' }, { value: 'NATURAL', label: 'Natural' }] },
              { name: 'vatRegime', label: 'IVA', type: 'select', required: true, defaultValue: e.vatRegime, options: [{ value: 'RESPONSABLE_IVA', label: 'Responsable de IVA' }, { value: 'NO_RESPONSABLE_IVA', label: 'No responsable' }] },
              { name: 'responsabilidades', label: 'Responsabilidades fiscales (RUT)', defaultValue: e.responsabilidades, placeholder: 'O-13, O-15, O-23, O-47 o R-99-PN' },
              { name: 'direccion', label: 'Dirección', defaultValue: e.direccion },
              { name: 'municipio', label: 'Municipio', defaultValue: e.municipio },
              { name: 'codigoMunicipio', label: 'Código DIVIPOLA', defaultValue: e.codigoMunicipio, placeholder: '11001' },
              { name: 'email', label: 'Correo de facturación', type: 'email', defaultValue: e.email },
              { name: 'telefono', label: 'Teléfono', defaultValue: e.telefono },
              { name: 'esAgenteRetencion', label: 'Somos agente de retención en la fuente', type: 'select', required: true, defaultValue: String(e.esAgenteRetencion), options: yesNo },
              { name: 'esGranContribuyente', label: 'Somos gran contribuyente (practicamos ReteIVA)', type: 'select', required: true, defaultValue: String(e.esGranContribuyente), options: yesNo },
              { name: 'esAutorretenedor', label: 'Somos autorretenedores', type: 'select', required: true, defaultValue: String(e.esAutorretenedor), options: yesNo },
              { name: 'esAgenteReteIca', label: 'Somos agente de ReteICA', type: 'select', required: true, defaultValue: String(e.esAgenteReteIca), options: yesNo },
            ]} />
          )}
        </div>
        {configured ? (
          <p>{e.razonSocial} · NIT {e.nit}-{e.dv} · {e.vatRegime === 'RESPONSABLE_IVA' ? 'Responsable de IVA' : 'No responsable de IVA'} · {e.responsabilidades} · {e.municipio} {e.codigoMunicipio}
            <br /><span className="text-muted-foreground">Agente de retención: {e.esAgenteRetencion ? 'sí' : 'no'} · Gran contribuyente: {e.esGranContribuyente ? 'sí' : 'no'} · Autorretenedor: {e.esAutorretenedor ? 'sí' : 'no'} · ReteICA: {e.esAgenteReteIca ? 'sí' : 'no'}</span></p>
        ) : <p className="text-destructive">Sin configurar: las facturas saldrían con un NIT de ejemplo.</p>}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Resoluciones de numeración</h2>
        {canManage && (
          <ActionDialog label="Resolución" title="Nueva resolución de numeración DIAN" description="Copie los datos de la resolución que la DIAN le autorizó (servicio de numeración). La clave técnica se guarda en la base y nunca se muestra completa." endpoint="/api/contabilidad/resoluciones" fields={[
            { name: 'documentKind', label: 'Documento', type: 'select', required: true, defaultValue: 'FACTURA', options: [{ value: 'FACTURA', label: 'Factura electrónica de venta' }, { value: 'DOCUMENTO_SOPORTE', label: 'Documento soporte (no obligados)' }] },
            { name: 'resolutionNumber', label: 'Número de resolución', required: true },
            { name: 'prefix', label: 'Prefijo', placeholder: 'p. ej. SETP o FE' },
            { name: 'environment', label: 'Ambiente', type: 'select', required: true, defaultValue: 'PRUEBAS', options: [{ value: 'PRUEBAS', label: 'Habilitación (pruebas)' }, { value: 'PRODUCCION', label: 'Producción' }] },
            { name: 'rangeFrom', label: 'Desde el número', type: 'number', required: true },
            { name: 'rangeTo', label: 'Hasta el número', type: 'number', required: true },
            { name: 'validFrom', label: 'Vigente desde', type: 'date', required: true },
            { name: 'validTo', label: 'Vigente hasta', type: 'date', required: true },
            { name: 'technicalKey', label: 'Clave técnica', type: 'password', full: true },
          ]} />
        )}
      </div>
      <DataTable title={`Resoluciones (${resolutions.length})`} columns={['Resolución', 'Rango', 'Vigencia', 'Siguiente', 'Estado', ...(canManage ? ['Acciones'] : [])]} minWidth={940} empty="Sin resoluciones: registre la que le autorizó la DIAN (o una de pruebas para habilitación)."
        rows={resolutions.map((r) => {
          const st = resolutionStatus(r, now)
          return {
            key: r.id,
            cells: [
              <div key="r" className="text-xs"><p className="font-medium">{r.resolutionNumber}</p><p className="text-muted-foreground">{r.documentKind === 'FACTURA' ? 'Factura de venta' : 'Documento soporte'} · {r.environment === 'PRODUCCION' ? 'Producción' : 'Habilitación'} · clave técnica {r.technicalKey ? `…${r.technicalKey.slice(-4)}` : 'sin registrar'}</p></div>,
              <span key="g" className="whitespace-nowrap font-mono text-xs">{r.prefix}{r.rangeFrom} – {r.prefix}{r.rangeTo}</span>,
              <span key="v" className="whitespace-nowrap text-xs">{formatDate(r.validFrom)} a {formatDate(r.validTo)}</span>,
              <span key="n" className="text-xs">{r.prefix}{r.nextNumber} · quedan {formatInt(st.remaining)}</span>,
              <div key="s" className="space-y-1"><Pill tone={st.usable ? (st.warning ? 'orange' : 'turquoise') : 'red'}>{st.usable ? 'Vigente' : 'No usable'}</Pill><p className="text-xs text-muted-foreground">{st.error ?? st.warning ?? ''}</p></div>,
              ...(canManage ? [<ActionDialog key="a" label="Editar" title={`Resolución ${r.resolutionNumber}`} endpoint={`/api/contabilidad/resoluciones/${r.id}`} method="PATCH" icon="check" variant="outline" size="sm" fields={[
                { name: 'active', label: 'Activa', type: 'select', required: true, defaultValue: String(r.active), options: yesNo },
                { name: 'technicalKey', label: 'Nueva clave técnica (opcional)', type: 'password', full: true },
              ]} />] : []),
            ],
          }
        })} />
      <DataTable title="Últimos envíos" columns={['Fecha', 'Documento', 'Resultado', 'Mensaje']} minWidth={800} empty="Aún no se han enviado documentos."
        rows={events.map((ev) => ({ key: ev.id, cells: [
          <span key="f" className="whitespace-nowrap text-xs">{formatDateTime(ev.createdAt)}</span>, <span key="d" className="font-mono text-xs">{ev.eventType} {ev.reference}</span>,
          <Pill key="s" tone={ev.status === 'ACEPTADA' ? 'turquoise' : ev.status === 'PENDIENTE' ? 'orange' : 'red'}>{ev.status}</Pill>,
          <span key="m" className="text-xs">{String((ev.payload as { message?: string } | null)?.message ?? '')}</span>,
        ] }))} />
      <Note>Antes de producción la DIAN exige superar el set de pruebas de habilitación con el proveedor tecnológico. Notas crédito y débito no requieren resolución de numeración: usan el prefijo NC.</Note>
    </div>
  )
}
