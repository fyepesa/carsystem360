import { formatCOP, formatDateTime } from '@/lib/format'
import {
  MAX_POR_ENVIO, PLANTILLA_DEFECTO, dailyLimit, loadAudience, loadEnvios, offerVars, sentToday,
} from '@/lib/email-marketing'
import { cupoDisponible, envioRates } from '@/lib/email-marketing-rules'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError } from '@/components/admin/module-ui'
import { EmailComposer } from '@/components/admin/marketing/email-composer'
import { EmailAudience } from '@/components/admin/marketing/email-audience'

const pct = (v: number | null) => (v === null ? '—' : `${v.toLocaleString('es-CO')} %`)

/** E-mail marketing: base de clientes con su autorización, envío de promociones y resultados por envío. */
export async function EmailTab({ canManage, canRfm, userEmail }: { canManage: boolean; canRfm: boolean; userEmail: string }) {
  let data
  try {
    const [audience, limite, hoy, envios, offer] = await Promise.all([loadAudience(canRfm), dailyLimit(), sentToday(), loadEnvios(), offerVars()])
    data = { audience, limite, hoy, envios, offer }
  } catch (e) {
    console.error('No se pudo cargar el e-mail marketing', e)
    return <LoadError what="el e-mail marketing" />
  }
  const { audience, limite, hoy, envios, offer } = data
  const aptos = audience.filter((r) => r.estado === 'apto')
  const conCorreo = audience.filter((r) => r.correo).length
  const bajas = audience.filter((r) => r.estado === 'dado_de_baja').length
  const cities = [...new Set(aptos.map((r) => r.ciudad?.trim()).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b, 'es'))

  return (
    <div className="space-y-6">
      <section className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {[
          ['Clientes en la base', audience.length, ''],
          ['Con correo', conCorreo, ''],
          ['Autorizados para promociones', aptos.length, 'text-emerald-600'],
          ['Se dieron de baja', bajas, 'text-red-600'],
          ['Enviados hoy / límite', `${hoy} / ${limite}`, ''],
        ].map(([label, n, cls]) => (
          <div key={label as string} className="surface-card p-4">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className={`text-2xl font-bold ${cls}`}>{n}</p>
          </div>
        ))}
      </section>

      <section className="surface-card space-y-2 p-6 text-sm">
        <h2 className="text-base font-semibold">Reglas del envío (Ley 1581 de 2012)</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>Solo reciben promociones los clientes que marcaron <strong>«Quiero recibir ofertas y promociones»</strong> en la solicitud web o en el registro del portal, o cuya autorización registró un asesor con su soporte. La autorización de seguimiento de una cotización no sirve para promociones.</li>
          <li>Cada correo dice quién lo envía y por qué lo recibe, y trae un enlace de <strong>baja de un clic</strong> que se respeta de inmediato (sin afectar los recordatorios de sus cotizaciones).</li>
          <li>El envío sale por el escenario de Make (evento <code>email.promocion</code>) con un límite diario de <strong>{limite}</strong> correos para no bloquear la cuenta de Gmail. Cada envío queda como campaña «Correo electrónico» en Campañas y ROAS.</li>
          <li>El botón del correo lleva al catálogo con el código del envío: los clics, solicitudes y ventas se miden solos.</li>
        </ul>
        {canManage && (
          <div className="pt-2">
            <ActionDialog
              label="Cambiar límite diario"
              title="Límite diario de correos"
              description="Gmail personal admite unos 500 destinatarios al día y Google Workspace unos 2.000; el plan gratuito de Make también tiene un tope mensual de operaciones. Empiece bajo y súbalo si no hay rebotes."
              endpoint="/api/marketing/configuracion"
              method="PATCH"
              variant="outline"
              size="sm"
              fixed={{ clave: 'email.limite_diario' }}
              fields={[{ name: 'valor', label: 'Correos por día', type: 'number', min: 1, required: true, defaultValue: String(limite) }]}
            />
          </div>
        )}
      </section>

      {canManage && (
        <EmailComposer
          recipients={aptos.map((r) => ({ nombre: r.saludo, tipo: r.tipo, ciudad: r.ciudad, rfm: r.rfm }))}
          cities={cities}
          canRfm={canRfm}
          vars={offer.vars}
          ofertaVigente={offer.vigente}
          plantilla={PLANTILLA_DEFECTO}
          cupoHoy={cupoDisponible(limite, hoy)}
          maxPorEnvio={MAX_POR_ENVIO}
          userEmail={userEmail}
        />
      )}

      <DataTable
        title="Envíos y resultados"
        subtitle="Entregados = aceptados por Make. Clics únicos por cliente. Solicitudes y ventas atribuidas con el código del envío."
        columns={['Envío', 'Asunto / segmento', 'Entregados', 'Clics (CTR)', 'Solicitudes', 'Ventas', 'Bajas']}
        minWidth={980}
        empty="Todavía no se ha hecho ningún envío."
        rows={envios.map((e) => {
          const r = envioRates(e)
          return {
            key: e.codigo,
            cells: [
              <div key="c" className="text-xs"><p className="font-mono font-semibold">{e.codigo}</p><p className="text-muted-foreground">{formatDateTime(e.fecha)}</p></div>,
              <div key="a" className="max-w-xs text-xs"><p className="font-medium">{e.asunto}</p><p className="text-muted-foreground">{e.segmento}</p></div>,
              <span key="d" className="text-xs">{e.entregados} de {e.destinatarios}{e.errores ? <span className="text-destructive"> · {e.errores} sin enviar</span> : null}</span>,
              <span key="k" className="text-xs">{e.clicsUnicos} ({pct(r.ctr)})</span>,
              <span key="s" className="text-xs">{e.solicitudes} ({pct(r.conversion)})</span>,
              <span key="v" className="text-xs">{e.ventas} · {formatCOP(e.valorVentas)}</span>,
              <span key="b" className="text-xs">{e.bajas} ({pct(r.bajas)})</span>,
            ],
          }
        })}
      />

      <EmailAudience rows={audience} canManage={canManage} />
    </div>
  )
}
