import { after } from 'next/server'
import { followUpConfig, loadAbResults, processReminders } from '@/lib/marketing'
import { MAX_RECORDATORIOS } from '@/lib/marketing-rules'
import { formatDateTime } from '@/lib/format'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill } from '@/components/admin/module-ui'

function plazoTexto(min: number): string {
  if (min < 60) return `${min} min`
  if (min % 1440 === 0) return `${min / 1440} día(s)`
  return `${Math.round((min / 60) * 10) / 10} h`
}

/** Recordatorios automáticos con versión A/B, autorización, tope de dos mensajes y enlace de baja. */
export async function RemindersTab({ canManage }: { canManage: boolean }) {
  let data
  try {
    const [cfg, ab] = await Promise.all([followUpConfig(), loadAbResults()])
    data = { cfg, ab }
  } catch (e) {
    console.error('No se pudieron cargar los recordatorios', e)
    return <LoadError what="los recordatorios" />
  }
  // Al abrir la vista se envían los que ya cumplieron el plazo (además del botón y del programador).
  after(async () => {
    try { await processReminders() } catch (e) { console.error('No se pudieron procesar los recordatorios', e) }
  })
  const { cfg, ab } = data
  const ganadora = ab.resultados.every((r) => r.conversion !== null)
    ? ab.resultados[0].conversion! === ab.resultados[1].conversion! ? 'Empate' : ab.resultados[0].conversion! > ab.resultados[1].conversion! ? 'Versión A' : 'Versión B'
    : 'Aún sin datos suficientes'

  return (
    <div className="space-y-6">
      <section className="surface-card space-y-2 p-6 text-sm">
        <h2 className="text-base font-semibold">Reglas del seguimiento</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>Solo a clientes que marcaron la autorización de <strong>seguimiento comercial</strong> (casilla aparte de la de tratamiento de datos).</li>
          <li>Máximo <strong>{MAX_RECORDATORIOS} mensajes</strong> por cotización, mientras siga abierta y vigente.</li>
          <li>Plazo: <strong>{plazoTexto(cfg.plazoMin)}</strong> después del envío de la cotización, y lo mismo entre el primero y el segundo. Para la prueba del jurado se puede bajar a 2 minutos.</li>
          <li>Cada mensaje trae un <strong>enlace de baja</strong>; al confirmarlo, el cliente queda sin autorización y no recibe más.</li>
          <li>La versión es fija por cotización (número par → A, impar → B) para comparar cuál convierte mejor.</li>
          <li>Se envían por correo (Resend, o Make como respaldo; evento <code>recordatorio.cotizacion</code>) cada hora entre 7 a. m. y 8 p. m., al registrar una cotización y con el botón de abajo. Quedan como tareas «Recordatorio n/2» con su versión.</li>
        </ul>
        {canManage && (
          <div className="flex flex-wrap gap-2 pt-2">
            <ActionDialog
              label="Cambiar plazo"
              title="Plazo de los recordatorios"
              description="Minutos desde el envío de la cotización (y entre el primero y el segundo). 1440 = un día; 2 para la prueba del jurado."
              endpoint="/api/marketing/configuracion"
              method="PATCH"
              variant="outline"
              size="sm"
              fixed={{ clave: 'seguimiento.plazo_min' }}
              fields={[{ name: 'valor', label: 'Minutos', type: 'number', min: 1, required: true, defaultValue: String(cfg.plazoMin) }]}
            />
            {(['A', 'B'] as const).map((v) => (
              <ActionDialog
                key={v}
                label={`Editar versión ${v}`}
                title={`Recordatorio, versión ${v}`}
                description="Variables: {nombre}, {cotizacion}, {producto}, {total}, {vigencia}. El enlace de baja se agrega siempre."
                endpoint="/api/marketing/configuracion"
                method="PATCH"
                variant="outline"
                size="sm"
                fixed={{ clave: `seguimiento.plantilla_${v}` }}
                fields={[{ name: 'valor', label: 'Mensaje', type: 'textarea', required: true, defaultValue: cfg.plantillas[v], full: true }]}
              />
            ))}
            <ActionDialog
              label="Enviar pendientes ahora"
              title="Enviar recordatorios pendientes"
              description="Revisa las cotizaciones abiertas y envía los recordatorios que ya cumplieron el plazo, con las reglas de arriba."
              endpoint="/api/marketing/recordatorios"
              size="sm"
              icon="send"
              fields={[]}
              submitLabel="Enviar"
            />
          </div>
        )}
      </section>

      <section className="grid gap-4 md:grid-cols-2">
        {(['A', 'B'] as const).map((v) => {
          const r = ab.resultados.find((x) => x.version === v)!
          return (
            <article key={v} className="surface-card space-y-2 p-5">
              <header className="flex items-center justify-between"><h3 className="text-sm font-semibold">Versión {v}</h3><Pill tone={v === 'A' ? 'electric' : 'orange'}>{r.conversion === null ? 'Sin datos' : `${r.conversion.toLocaleString('es-CO')} % de conversión`}</Pill></header>
              <p className="rounded-md bg-muted p-3 text-xs">{cfg.plantillas[v]}</p>
              <p className="text-xs text-muted-foreground">{r.enviados} mensajes · {r.cotizaciones} cotizaciones · {r.ganadas} ganadas</p>
            </article>
          )
        })}
      </section>
      <p className="text-sm"><strong>Resultado A/B:</strong> {ganadora}. Es el mismo dato del indicador 9 en Inteligencia de Negocios.</p>

      <DataTable
        title="Últimos recordatorios"
        columns={['Recordatorio', 'Cliente', 'Versión', 'Fecha', 'Estado de la cotización']}
        minWidth={760}
        empty="Todavía no se ha enviado ningún recordatorio."
        rows={ab.recientes.map((r, i) => ({
          key: `${r.titulo}-${i}`,
          cells: [
            <span key="t" className="text-xs font-medium">{r.titulo}</span>,
            <span key="c" className="text-xs">{r.cliente}</span>,
            <Pill key="v" tone={r.version === 'A' ? 'electric' : 'orange'}>{r.version}</Pill>,
            <span key="f" className="text-xs">{formatDateTime(r.fecha)}</span>,
            <span key="e" className="text-xs">{r.estado}</span>,
          ],
        }))}
      />
    </div>
  )
}
