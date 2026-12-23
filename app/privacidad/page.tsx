import type { Metadata } from 'next'
import Link from 'next/link'
import { PublicShell } from '@/components/public/public-shell'
import { responsable } from '@/lib/privacidad'
import { PLAZOS, POLITICA_VERSION, POLITICA_VIGENCIA } from '@/lib/privacidad-rules'
import { HabeasForm } from './habeas-form'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Política de tratamiento de datos personales',
  description: 'Cómo tratamos sus datos personales y cómo ejercer sus derechos de conocer, actualizar, rectificar y suprimir (Ley 1581 de 2012).',
  alternates: { canonical: '/privacidad' },
}

const fechaLarga = (iso: string) =>
  new Intl.DateTimeFormat('es-CO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`))

function H2({ id, children }: { id?: string; children: React.ReactNode }) {
  return <h2 id={id} className="scroll-mt-24 pt-4 text-lg font-semibold">{children}</h2>
}

/**
 * Política de tratamiento de la información (Ley 1581 de 2012; Decreto 1377 de 2013, art. 13, compilado en el
 * Decreto 1074 de 2015). Los datos del responsable salen de Contabilidad → Empresa y de Configuración.
 * Si cambia el texto, suba POLITICA_VERSION en lib/privacidad-rules.ts.
 */
export default async function PrivacidadPage() {
  const r = await responsable()
  const contacto = [r.direccion && `${r.direccion}, ${r.ciudad ?? ''}`.trim().replace(/,$/, ''), r.correo, r.telefono].filter(Boolean)
  return (
    <PublicShell>
      <article className="mx-auto max-w-3xl space-y-3 text-sm leading-relaxed">
        <header className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-orange">Ley 1581 de 2012</p>
          <h1 className="text-2xl font-bold">Política de tratamiento de datos personales</h1>
          <p className="text-muted-foreground">Versión {POLITICA_VERSION} · vigente desde el {fechaLarga(POLITICA_VIGENCIA)}</p>
          <nav className="flex flex-wrap gap-2 pt-2 text-xs">
            <a href="#derechos" className="rounded-full border px-3 py-1 hover:bg-muted">Sus derechos</a>
            <a href="#procedimiento" className="rounded-full border px-3 py-1 hover:bg-muted">Plazos de respuesta</a>
            <a href="#solicitud" className="rounded-full border bg-primary px-3 py-1 font-medium text-primary-foreground">Hacer una solicitud</a>
          </nav>
        </header>

        <H2>1. Responsable del tratamiento</H2>
        <p>
          <strong>{r.razonSocial}</strong>{r.nit ? `, NIT ${r.nit}` : ''}, con domicilio en {r.ciudad ?? 'Medellín'}, Colombia.
          {contacto.length > 0 && <> Contacto para temas de datos personales: {contacto.join(' · ')}.</>}
        </p>
        <p>En esta política «nosotros» es {r.razonSocial} y «usted» o «titular» es la persona a quien se refieren los datos.</p>

        <H2>2. Qué datos tratamos</H2>
        <ul className="list-disc space-y-1 pl-5">
          <li>Identificación y contacto: nombre o razón social, tipo y número de documento, teléfono, correo, ciudad, barrio y dirección de entrega, persona de contacto del taller.</li>
          <li>Información comercial: vehículos (marca, línea, año, placa), cotizaciones, pedidos, pagos, facturas, garantías, PQR y conversaciones con nuestros asesores.</li>
          <li>Datos técnicos mínimos: dirección IP y navegador en el momento de dar una autorización (como prueba) y cookies de sesión necesarias para ingresar al portal.</li>
        </ul>
        <p>No pedimos datos sensibles (salud, origen étnico, orientación política o religiosa, biometría). No recolectamos de forma intencional datos de niños, niñas o adolescentes; si un menor nos contacta, solo tratamos sus datos con autorización de su representante legal y respetando su interés superior.</p>

        <H2>3. Para qué usamos sus datos (finalidades)</H2>
        <p>Cada finalidad se autoriza por separado. Puede aceptar unas y no otras.</p>
        <ol className="list-decimal space-y-1 pl-5">
          <li><strong>Atender su solicitud y la relación comercial</strong> (obligatoria para poder atenderle): cotizar, vender, facturar electrónicamente, despachar y entregar, cobrar, atender garantías y PQR, cumplir obligaciones contables, tributarias y legales.</li>
          <li><strong>Seguimiento comercial</strong> (opcional): contactarle sobre una cotización enviada, con un máximo de dos recordatorios.</li>
          <li><strong>Ofertas y promociones</strong> (opcional): enviarle por correo ofertas, lanzamientos y descuentos. Cada correo trae un enlace para darse de baja.</li>
          <li><strong>Análisis interno</strong>: estadísticas de ventas, segmentación y calidad del servicio, con datos agregados o seudonimizados cuando es posible.</li>
        </ol>

        <H2>4. Con quién compartimos sus datos</H2>
        <p>
          No vendemos ni cedemos sus datos. Los compartimos solo con proveedores que los tratan por cuenta nuestra (encargados), bajo contrato y con las
          medidas de seguridad de la ley: alojamiento de la base de datos y de la aplicación (Supabase y Vercel, con servidores en Brasil y Estados Unidos),
          envío de correos (Resend), automatización de mensajes (Make), asistencia con inteligencia artificial para redactar respuestas (Anthropic), y el
          proveedor tecnológico de facturación electrónica ante la DIAN. Por esto puede haber transmisión internacional de datos, permitida por el artículo
          26 de la Ley 1581 y el artículo 25 del Decreto 1377 de 2013. También entregamos información a autoridades cuando una norma o una orden lo exige.
        </p>

        <H2 id="derechos">5. Sus derechos</H2>
        <p>Como titular usted puede, de forma gratuita (art. 8 de la Ley 1581):</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Conocer los datos que tenemos de usted y para qué los usamos.</li>
          <li>Actualizar y corregir (rectificar) sus datos.</li>
          <li>Pedir prueba de la autorización que nos dio.</li>
          <li>Revocar una autorización o pedir que suprimamos sus datos, salvo cuando una ley o un contrato nos obligue a conservarlos (por ejemplo, facturas y soportes contables, que se guardan 10 años). En ese caso los bloqueamos para cualquier otro uso.</li>
          <li>Presentar quejas ante la Superintendencia de Industria y Comercio (SIC) después de agotar el trámite con nosotros.</li>
        </ul>

        <H2 id="procedimiento">6. Cómo hacer una solicitud y en cuánto tiempo respondemos</H2>
        <p>
          Puede usar el formulario de esta página{r.correo ? <>, escribir a <a className="font-medium text-primary underline" href={`mailto:${r.correo}`}>{r.correo}</a></> : ''} o
          acercarse a nuestro punto de venta. El área encargada es Atención al cliente, con la supervisión de la Gerencia. Debe indicar su nombre, documento,
          un medio de respuesta y lo que pide. Podemos verificar su identidad antes de entregar o cambiar información.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] border text-left text-xs">
            <thead className="bg-muted"><tr><th className="p-2">Tipo</th><th className="p-2">Plazo máximo</th><th className="p-2">Prórroga (le avisamos antes)</th></tr></thead>
            <tbody>
              <tr className="border-t"><td className="p-2">Consulta (conocer sus datos o la autorización)</td><td className="p-2">{PLAZOS.CONSULTA.dias} días hábiles</td><td className="p-2">Hasta {PLAZOS.CONSULTA.prorroga} días hábiles más</td></tr>
              <tr className="border-t"><td className="p-2">Reclamo (corregir, actualizar, suprimir, revocar)</td><td className="p-2">{PLAZOS.RECLAMO.dias} días hábiles</td><td className="p-2">Hasta {PLAZOS.RECLAMO.prorroga} días hábiles más</td></tr>
            </tbody>
          </table>
        </div>
        <p className="text-muted-foreground">
          Los plazos se cuentan desde el día hábil siguiente a la recepción. Si a un reclamo le falta información, se la pediremos dentro de los 5 días
          hábiles siguientes; si pasan 2 meses sin recibirla, entenderemos que desistió. Mientras se tramita un reclamo, su registro queda marcado como
          «reclamo en trámite».
        </p>

        <H2>7. Seguridad y conservación</H2>
        <p>
          Aplicamos control de acceso por roles, cifrado en tránsito, registro de auditoría y copias de respaldo. Conservamos los datos mientras dure la
          relación comercial y el tiempo que exijan las normas contables, tributarias y de garantía; después los eliminamos o anonimizamos.
        </p>

        <H2>8. Vigencia y cambios</H2>
        <p>
          Esta política rige desde el {fechaLarga(POLITICA_VIGENCIA)}. Si cambia de forma sustancial, lo publicaremos en esta página antes de aplicarla y,
          cuando la ley lo exija, le pediremos una nueva autorización. Cada autorización que usted nos da queda registrada con la fecha, la finalidad y la
          versión de esta política.
        </p>

        <section id="solicitud" className="scroll-mt-24 pt-6">
          <HabeasForm />
        </section>
        <p className="pt-4 text-xs text-muted-foreground">
          ¿Quiere dejar de recibir correos? Use el enlace «darse de baja» del mensaje o <Link className="underline" href="#solicitud">haga una solicitud de revocatoria</Link>.
        </p>
      </article>
    </PublicShell>
  )
}
