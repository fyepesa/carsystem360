import Link from 'next/link'
import { AlertTriangle, ExternalLink, FileText } from 'lucide-react'
import { prisma } from '@/lib/db'
import { formatDate } from '@/lib/format'
import { responsable } from '@/lib/privacidad'
import {
  ABIERTAS, CANALES_SOLICITUD, DOCUMENTOS_TITULAR, ESTADOS_SOLICITUD, PLAZOS, RELACIONES, TIPOS_SOLICITUD, businessDaysLeft, claseDe, fechaDesistimiento,
  maskDoc, semaforo, type EstadoSolicitud, type Semaforo, type TipoSolicitud,
} from '@/lib/privacidad-rules'
import { ActionDialog, type ActionField } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill, type PillTone } from '@/components/admin/module-ui'

const SEMAFORO: Record<Semaforo, { tone: PillTone; label: (n: number) => string }> = {
  vencida: { tone: 'red', label: (n) => `Vencida hace ${-n} día(s) hábil(es)` },
  hoy: { tone: 'red', label: () => 'Vence hoy' },
  proxima: { tone: 'orange', label: (n) => `Vence en ${n} día(s) hábil(es)` },
  a_tiempo: { tone: 'turquoise', label: (n) => `${n} día(s) hábil(es)` },
  pausada: { tone: 'muted', label: () => 'Término suspendido' },
  cerrada: { tone: 'muted', label: () => 'Cerrada' },
}

const opt = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }))
const SI_NO = [{ value: 'SI', label: 'Sí' }, { value: 'NO', label: 'No' }]

function responderFields(tipo: TipoSolicitud, vinculado: boolean): ActionField[] {
  const base: ActionField[] = [{ name: 'respuesta', label: 'Respuesta al titular', type: 'textarea', required: true, hint: 'Se envía por correo con el saludo y el aviso de que puede acudir a la SIC.' }]
  if ((tipo === 'CONSULTA' || tipo === 'PRUEBA') && vinculado) {
    return [...base, { name: 'adjuntarDatos', label: 'Adjuntar el reporte de datos y autorizaciones', type: 'select', options: SI_NO, defaultValue: 'SI', full: true }]
  }
  if (tipo === 'ACTUALIZACION' || tipo === 'RECTIFICACION') {
    return [
      ...base,
      { name: 'nombre', label: 'Nombre corregido' }, { name: 'documento', label: 'Documento corregido' },
      { name: 'telefono', label: 'Teléfono nuevo', type: 'tel' }, { name: 'correo', label: 'Correo nuevo', type: 'email' },
      { name: 'ciudad', label: 'Ciudad' }, { name: 'direccion', label: 'Dirección' },
    ]
  }
  if (tipo === 'REVOCATORIA') {
    return [...base, { name: 'finalidades', label: 'Autorización que revoca', type: 'select', required: true, defaultValue: 'AMBAS', full: true, options: [
      { value: 'AMBAS', label: 'Seguimiento comercial y promociones' }, { value: 'SEGUIMIENTO', label: 'Solo seguimiento comercial' }, { value: 'PROMOCIONES', label: 'Solo promociones por correo' },
    ], hint: 'La autorización de tratamiento para atender pedidos y facturas no se revoca aquí: si el titular la retira, tramítelo como supresión.' }]
  }
  if (tipo === 'SUPRESION') {
    return [...base, { name: 'confirmarSupresion', label: 'Confirmo la supresión (no se puede deshacer)', type: 'select', required: true, options: SI_NO, full: true, hint: 'Sin pedidos ni facturas: se anonimiza el cliente. Con soportes contables: se bloquea para usos comerciales y se conserva lo que exige la ley.' }]
  }
  return base
}

/** PQR → Habeas data: consultas y reclamos de titulares con los plazos de la Ley 1581 (días hábiles). */
export async function HabeasTab({ canManage, customers }: { canManage: boolean; customers: { value: string; label: string }[] }) {
  let rows: Awaited<ReturnType<typeof load>> = []
  let failed = false
  async function load() {
    return prisma.habeasRequest.findMany({
      orderBy: [{ receivedAt: 'desc' }],
      take: 150,
      include: { customer: { select: { code: true, name: true } } },
    })
  }
  const [r] = await Promise.all([responsable().catch(() => null)])
  try {
    rows = await load()
  } catch (e) {
    console.error('No se pudieron cargar las solicitudes de datos personales', e)
    failed = true
  }
  const now = new Date()
  const abiertas = rows.filter((x) => ABIERTAS.includes(x.status as EstadoSolicitud))
  const sem = abiertas.map((x) => semaforo(x, now))
  const vencidas = sem.filter((s) => s === 'vencida' || s === 'hoy').length
  const proximas = sem.filter((s) => s === 'proxima').length
  const cerradas = rows.filter((x) => x.respondedAt && x.status === 'RESPONDIDA')
  const aTiempo = cerradas.filter((x) => !x.dueAt || x.respondedAt! <= x.dueAt).length

  const radicarFields: ActionField[] = [
    { name: 'tipo', label: 'Tipo de solicitud', type: 'select', required: true, options: opt(TIPOS_SOLICITUD), full: true },
    { name: 'canal', label: 'Canal de recepción', type: 'select', required: true, options: CANALES_SOLICITUD.map((c) => ({ value: c, label: c })) },
    { name: 'relacion', label: 'Quien solicita', type: 'select', required: true, options: opt(RELACIONES), defaultValue: 'TITULAR' },
    { name: 'nombre', label: 'Nombre del titular', required: true, full: true },
    { name: 'tipoDocumento', label: 'Tipo de documento', type: 'select', required: true, options: DOCUMENTOS_TITULAR.map((d) => ({ value: d, label: d })), defaultValue: 'CC' },
    { name: 'documento', label: 'Número de documento', required: true },
    { name: 'correo', label: 'Correo para responder', type: 'email' },
    { name: 'telefono', label: 'Teléfono', type: 'tel' },
    { name: 'customerId', label: 'Cliente (si ya lo identificó)', type: 'select', options: customers, placeholder: 'Buscar por documento o correo', full: true },
    { name: 'descripcion', label: 'Detalle de la solicitud', type: 'textarea', required: true },
  ]

  return (
    <div className="space-y-4">
      {r && r.faltantes.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-orange/40 bg-orange/5 p-4 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-orange-dark" />
          <p>
            La política publicada aún no muestra: <strong>{r.faltantes.join(', ')}</strong>. El Decreto 1377 de 2013 (art. 13) exige estos datos del responsable.
            Complételos en <Link className="font-medium underline" href="/admin/contabilidad?vista=facturacion">Contabilidad → Facturación electrónica (datos del emisor)</Link>; el correo para
            solicitudes también puede fijarse con el parámetro <code>privacidad.correo</code> en <Link className="underline" href="/admin/configuracion">Configuración</Link>.
          </p>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-4">
        {[
          { k: 'Abiertas', v: abiertas.length, tone: '' },
          { k: 'Vencidas o vencen hoy', v: vencidas, tone: vencidas ? 'text-destructive' : '' },
          { k: 'Vencen en 3 días hábiles o menos', v: proximas, tone: proximas ? 'text-orange-dark' : '' },
          { k: 'Respondidas a tiempo', v: cerradas.length ? `${Math.round((aTiempo / cerradas.length) * 100)} %` : '—', tone: '' },
        ].map((x) => (
          <div key={x.k} className="surface-card p-4">
            <p className="text-xs text-muted-foreground">{x.k}</p>
            <p className={`text-2xl font-bold ${x.tone}`}>{x.v}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Consultas: {PLAZOS.CONSULTA.dias} días hábiles (+{PLAZOS.CONSULTA.prorroga}). Reclamos: {PLAZOS.RECLAMO.dias} días hábiles (+{PLAZOS.RECLAMO.prorroga}). Se descuentan sábados, domingos y festivos de Colombia.{' '}
          <Link href="/privacidad" target="_blank" className="inline-flex items-center gap-1 font-medium text-primary underline">Ver política publicada <ExternalLink className="h-3 w-3" /></Link>
        </p>
        {canManage && (
          <ActionDialog label="Radicar solicitud" title="Radicar solicitud de datos personales" description="Para solicitudes que llegan por correo, mostrador, teléfono o WhatsApp. El vencimiento se calcula en días hábiles y el titular recibe el acuse si deja correo." endpoint="/api/habeas" icon="clipboard" fields={radicarFields} submitLabel="Radicar" />
        )}
      </div>

      {failed ? (
        <LoadError what="las solicitudes de datos personales" />
      ) : (
        <DataTable
          title={`Solicitudes de titulares (${rows.length})`}
          subtitle="Consultas y reclamos de la Ley 1581 de 2012. Verifique la identidad antes de entregar o cambiar datos."
          columns={['Radicado y tipo', 'Titular', 'Estado y plazo', 'Detalle / respuesta', 'Acciones']}
          minWidth={960}
          empty="No hay solicitudes de titulares. Llegan desde el formulario de /privacidad o se radican aquí."
          rows={rows.map((x) => {
            const tipo = x.type as TipoSolicitud
            const s = semaforo(x, now)
            const left = x.dueAt ? businessDaysLeft(now, x.dueAt) : 0
            const abierta = ABIERTAS.includes(x.status as EstadoSolicitud)
            const sm = SEMAFORO[s]
            const acciones: React.ReactNode[] = []
            if (canManage && abierta) {
              if (!x.identityVerified || !x.customerId) {
                acciones.push(<ActionDialog key="v" label={x.identityVerified ? 'Vincular cliente' : 'Verificar identidad'} title={`Verificar identidad · ${x.code}`} description={`Compare el documento ${x.documentType} ${x.documentNumber} con la ficha del cliente o pida copia del documento. Si actúa un tercero, exija el poder o la prueba de la calidad de causahabiente.`} endpoint={`/api/habeas/${x.id}`} method="PATCH" fixed={{ accion: 'verificar' }} icon="check" variant="outline" size="sm" fields={[
                  { name: 'nota', label: 'Cómo se verificó', type: 'textarea', required: true, placeholder: 'Ej.: Documento coincide con la ficha C015 y respondió desde el correo registrado.', defaultValue: x.identityNote ?? undefined },
                  { name: 'customerId', label: 'Cliente vinculado', type: 'select', options: customers, defaultValue: x.customerId ?? undefined, placeholder: 'No es cliente / no tenemos datos', full: true },
                ]} submitLabel="Marcar verificada" />)
              }
              if (x.status === 'INCOMPLETA') {
                acciones.push(<ActionDialog key="c" label="Información recibida" title={`Reclamo completo · ${x.code}`} description="El plazo de 15 días hábiles vuelve a contar desde hoy." endpoint={`/api/habeas/${x.id}`} method="PATCH" fixed={{ accion: 'completa' }} icon="check" variant="outline" size="sm" fields={[{ name: 'nota', label: 'Qué envió el titular', type: 'textarea' }]} submitLabel="Reanudar término" />)
                if (x.incompleteAt && now >= fechaDesistimiento(x.incompleteAt)) {
                  acciones.push(<ActionDialog key="d" label="Cerrar por desistimiento" title={`Desistimiento · ${x.code}`} description="Pasaron 2 meses sin que el titular enviara lo pedido (art. 15 de la Ley 1581)." endpoint={`/api/habeas/${x.id}`} method="PATCH" fixed={{ accion: 'desistir' }} icon="power" variant="outline" size="sm" fields={[]} submitLabel="Cerrar" />)
                }
              } else {
                if (claseDe(tipo) === 'RECLAMO' && x.status === 'RECIBIDA') {
                  acciones.push(<ActionDialog key="i" label="Pedir información" title={`Reclamo incompleto · ${x.code}`} description="La ley da 5 días hábiles desde la radicación para pedirlo. El término queda suspendido hasta que el titular responda." endpoint={`/api/habeas/${x.id}`} method="PATCH" fixed={{ accion: 'incompleta' }} icon="send" variant="outline" size="sm" fields={[{ name: 'mensaje', label: 'Qué le falta al reclamo', type: 'textarea', required: true }]} submitLabel="Enviar requerimiento" />)
                }
                if (!x.extendedAt) {
                  acciones.push(<ActionDialog key="p" label="Prorrogar" title={`Prórroga · ${x.code}`} description={`Una sola vez, antes del vencimiento: +${PLAZOS[claseDe(tipo)].prorroga} días hábiles. Se informa al titular el motivo y la nueva fecha.`} endpoint={`/api/habeas/${x.id}`} method="PATCH" fixed={{ accion: 'prorrogar' }} icon="clipboard" variant="outline" size="sm" fields={[{ name: 'motivo', label: 'Motivo', type: 'textarea', required: true }]} submitLabel="Prorrogar" />)
                }
                acciones.push(<ActionDialog key="r" label="Responder" title={`Responder · ${x.code}`} description={TIPOS_SOLICITUD[tipo]} endpoint={`/api/habeas/${x.id}`} method="PATCH" fixed={{ accion: 'responder' }} icon="send" size="sm" fields={responderFields(tipo, Boolean(x.customerId))} submitLabel="Responder y cerrar" />)
              }
            }
            if (canManage && x.customerId) {
              acciones.push(<a key="ver" href={`/api/habeas/${x.id}/datos`} target="_blank" rel="noopener" className="inline-flex items-center gap-1 text-xs font-medium text-primary underline"><FileText className="h-3 w-3" /> Ver datos del titular</a>)
            }
            return {
              key: x.id,
              cells: [
                <div key="c" className="max-w-[160px] space-y-1 text-xs"><p className="font-mono font-semibold">{x.code}</p><p className="text-muted-foreground">{formatDate(x.receivedAt)} · {x.channel}</p><p className="font-medium">{TIPOS_SOLICITUD[tipo] ?? x.type}</p></div>,
                <div key="t" className="space-y-1 text-xs">
                  <p className="font-medium">{x.requesterName}</p>
                  <p className="text-muted-foreground">{x.documentType} {maskDoc(x.documentNumber)}{x.relation !== 'TITULAR' ? ` · ${RELACIONES[x.relation as keyof typeof RELACIONES] ?? x.relation}` : ''}</p>
                  <p className="text-muted-foreground">{x.customer ? `${x.customer.code} · ${x.customer.name}` : 'Sin cliente vinculado'}</p>
                  <Pill tone={x.identityVerified ? 'turquoise' : 'orange'}>{x.identityVerified ? 'Identidad verificada' : 'Identidad sin verificar'}</Pill>
                </div>,
                <div key="e" className="space-y-1 text-xs">
                  <Pill tone={abierta ? sm.tone : x.status === 'RESPONDIDA' ? 'turquoise' : 'muted'}>{ESTADOS_SOLICITUD[x.status as EstadoSolicitud] ?? x.status}</Pill>
                  {abierta && <p className={s === 'vencida' || s === 'hoy' ? 'font-semibold text-destructive' : 'text-muted-foreground'}>{sm.label(left)}</p>}
                  {abierta && x.dueAt && <p className="text-muted-foreground">Vence {formatDate(x.dueAt)}{x.extendedAt ? ' (prorrogada)' : ''}</p>}
                  {x.status === 'INCOMPLETA' && x.incompleteAt && <p className="text-muted-foreground">Desiste el {formatDate(fechaDesistimiento(x.incompleteAt))}</p>}
                  {x.respondedAt && <p className="text-muted-foreground">Respondida {formatDate(x.respondedAt)}{x.dueAt && x.respondedAt > x.dueAt ? ' · fuera de término' : ''}</p>}
                </div>,
                <div key="d" className="max-w-[200px] space-y-1 text-xs">
                  <p className="line-clamp-3">{x.description}</p>
                  {x.actionTaken && <p className="text-muted-foreground">→ {x.actionTaken}</p>}
                  {x.responsibleName && <p className="text-muted-foreground">Responsable: {x.responsibleName}</p>}
                </div>,
                acciones.length ? <div key="a" className="flex min-w-[165px] flex-col items-stretch gap-2 [&_button]:justify-start">{acciones}</div> : <span key="a" className="text-xs text-muted-foreground">—</span>,
              ],
            }
          })}
        />
      )}
    </div>
  )
}
