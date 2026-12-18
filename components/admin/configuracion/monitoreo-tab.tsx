import type { ReactNode } from 'react'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, Pill } from '@/components/admin/module-ui'
import type { PillTone } from '@/components/admin/module-ui'
import { formatDateTime, formatInt } from '@/lib/format'
import { panelMonitoreo, type PanelMonitoreo } from '@/lib/monitoreo'
import { RESPALDO_VENCIDO_HORAS, estadoRespaldo } from '@/lib/monitoreo-rules'

const RESPALDO: Record<ReturnType<typeof estadoRespaldo>, { tone: PillTone; label: string; nota: string }> = {
  AL_DIA: { tone: 'turquoise', label: 'Al día', nota: 'El último respaldo se restauró y verificó en una base de prueba.' },
  VENCIDO: { tone: 'orange', label: 'Vencido', nota: `No hay un respaldo correcto en las últimas ${RESPALDO_VENCIDO_HORAS} h. Revise GitHub Actions.` },
  FALLIDO: { tone: 'red', label: 'Falló', nota: 'El último respaldo o su prueba de restauración falló. Revise la ejecución.' },
  SIN_DATOS: { tone: 'muted', label: 'Sin reportes', nota: 'Aún no llega ningún reporte del flujo «Respaldo diario» de GitHub Actions.' },
}

function Tarjeta({ titulo, valor, nota, tono }: { titulo: string; valor: ReactNode; nota: string; tono?: PillTone }) {
  return (
    <div className="surface-card p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{titulo}</p>
      <div className="mt-1 text-2xl font-bold">{tono ? <Pill tone={tono}>{valor}</Pill> : valor}</div>
      <p className="mt-1 text-xs text-muted-foreground">{nota}</p>
    </div>
  )
}

const kb = (b?: number) => (b ? `${formatInt(Math.round(b / 1024))} KB` : '—')

export async function MonitoreoTab({ canManage }: { canManage: boolean }) {
  let p: PanelMonitoreo
  try {
    p = await panelMonitoreo()
  } catch (e) {
    console.error('No se pudo cargar el monitoreo', e)
    return <LoadError what="el monitoreo" />
  }
  const ultimo = p.respaldos[0] ?? null
  const est = RESPALDO[estadoRespaldo(ultimo)]

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Tarjeta titulo="Errores últimas 24 h" valor={formatInt(p.total24h)} tono={p.total24h ? 'red' : 'turquoise'} nota={`${p.grupos24h.length} grupo(s) distintos · ${formatInt(p.total7d)} en 7 días`} />
        <Tarjeta titulo="Último aviso enviado" valor={<span className="text-base">{p.ultimoAviso ? formatDateTime(p.ultimoAviso) : 'Ninguno'}</span>} nota="Revisión automática cada hora; un correo por hora como máximo." />
        <Tarjeta titulo="Destinatarios de alertas" valor={formatInt(p.destinatarios)} tono={p.destinatarios ? undefined : 'orange'} nota={p.destinatarios ? 'Parámetro correo.alertas (o ALERTAS_EMAIL / EMAIL_INTERNO).' : 'Defina el parámetro correo.alertas para recibir los correos.'} />
        <Tarjeta titulo="Respaldo diario" valor={est.label} tono={est.tone} nota={ultimo ? `${formatDateTime(ultimo.fecha)} · ${est.nota}` : est.nota} />
      </div>

      {canManage && (
        <div className="flex flex-wrap gap-2">
          <ActionDialog label="Revisar y avisar ahora" title="Revisar errores" description="Busca errores nuevos desde el último aviso y, si hay, envía el correo y el aviso en la campana a los administradores." endpoint="/api/monitoreo/revisar" variant="outline" icon="send" fields={[]} submitLabel="Revisar" />
        </div>
      )}

      <DataTable
        title={`Errores del servidor, últimas 24 h (${p.grupos24h.length} grupos)`}
        subtitle="Agrupados por origen y mensaje. Los mensajes se guardan sin correos, teléfonos, documentos ni credenciales."
        columns={['Veces', 'Origen', 'Mensaje', 'Rutas', 'Primera', 'Última']}
        minWidth={980}
        empty="Sin errores en las últimas 24 horas."
        rows={p.grupos24h.slice(0, 50).map((g) => ({
          key: g.firma,
          cells: [
            <Pill key="v" tone={g.veces >= 10 ? 'red' : 'orange'}>{formatInt(g.veces)}</Pill>,
            <span key="o" className="text-xs font-medium">{g.origen}</span>,
            <span key="m" className="text-xs text-muted-foreground">{g.mensaje}</span>,
            <span key="r" className="font-mono text-xs">{g.rutas.join(', ') || '—'}</span>,
            <span key="p" className="whitespace-nowrap text-xs">{formatDateTime(g.primera)}</span>,
            <span key="u" className="whitespace-nowrap text-xs">{formatDateTime(g.ultima)}</span>,
          ],
        }))}
      />

      <DataTable
        title="Respaldos y pruebas de restauración (últimos 10)"
        subtitle="GitHub Actions saca un respaldo de Supabase cada noche, lo restaura en una base desechable y compara tabla por tabla."
        columns={['Fecha', 'Estado', 'Tablas', 'Filas', 'Tamaño', 'Duración', 'Detalle']}
        minWidth={900}
        empty="Sin reportes todavía."
        rows={p.respaldos.map((r, i) => ({
          key: `${r.fecha.toISOString()}-${i}`,
          cells: [
            <span key="f" className="whitespace-nowrap text-xs">{formatDateTime(r.fecha)}</span>,
            <Pill key="e" tone={r.estado === 'OK' ? 'turquoise' : 'red'}>{r.estado === 'OK' ? 'Verificado' : 'Falló'}</Pill>,
            <span key="t" className="text-xs">{r.tablas ?? '—'}</span>,
            <span key="n" className="text-xs">{r.filas != null ? formatInt(r.filas) : '—'}</span>,
            <span key="s" className="text-xs">{kb(r.tamanoBytes)}</span>,
            <span key="d" className="text-xs">{r.duracionSeg != null ? `${r.duracionSeg} s` : '—'}</span>,
            <span key="x" className="text-xs text-muted-foreground">
              {r.detalle ?? ''}
              {r.ejecucion && <> <a href={r.ejecucion} target="_blank" rel="noreferrer" className="text-accent hover:underline">Ver ejecución</a></>}
            </span>,
          ],
        }))}
      />
    </div>
  )
}
