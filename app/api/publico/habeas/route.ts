import { NextResponse } from 'next/server'
import { z } from 'zod'
import { audit } from '@/lib/authz'
import { parseBody, reqText, serverError } from '@/lib/api'
import { clientIp, sharedRateLimit } from '@/lib/rate-limit'
import { fechaLegal, radicarSolicitud } from '@/lib/habeas'
import { DOCUMENTOS_TITULAR, RELACIONES, TIPOS_SOLICITUD, claseDe, type TipoSolicitud } from '@/lib/privacidad-rules'

export const dynamic = 'force-dynamic'

const schema = z.object({
  tipo: z.enum(Object.keys(TIPOS_SOLICITUD) as [TipoSolicitud, ...TipoSolicitud[]], { error: 'Seleccione qué necesita.' }),
  nombre: reqText('El nombre', 120, 3),
  tipoDocumento: z.enum(DOCUMENTOS_TITULAR, { error: 'Seleccione el tipo de documento.' }),
  documento: z.string({ error: 'Escriba el número de documento.' }).trim().regex(/^[0-9A-Za-z-]{4,20}$/, { message: 'Escriba el número de documento sin puntos.' }),
  correo: z.string().trim().toLowerCase().email({ message: 'Correo electrónico inválido.' }).max(120).optional().or(z.literal('').transform(() => undefined)),
  telefono: z.string().trim().regex(/^[0-9 +()-]{7,20}$/, { message: 'Teléfono inválido (7 a 20 dígitos).' }).optional().or(z.literal('').transform(() => undefined)),
  relacion: z.enum(Object.keys(RELACIONES) as [string, ...string[]]).default('TITULAR'),
  descripcion: reqText('El detalle', 1500, 10),
  sitio: z.string().max(0, { message: 'Solicitud inválida.' }).optional(),
}).refine((d) => d.correo || d.telefono, { message: 'Indique un correo o un teléfono para responderle.' })

/** Radica una consulta o reclamo de un titular de datos (público, sin sesión). */
export async function POST(req: Request) {
  const ip = clientIp(req)
  const rl = await sharedRateLimit(`habeas:${ip}`, 5, 60 * 60_000)
  if (!rl.ok) return NextResponse.json({ error: `Demasiadas solicitudes desde esta conexión. Intente en ${Math.ceil(rl.retryAfterSec / 60)} min.` }, { status: 429 })
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  try {
    const r = await radicarSolicitud({ ...d, tipoDocumento: d.tipoDocumento, canal: 'Formulario web' })
    await audit(null, 'RADICAR_HABEAS', 'HabeasRequest', r.id, { codigo: r.code, tipo: d.tipo, canal: 'Formulario web', clienteVinculado: Boolean(r.customerId) })
    const clase = claseDe(d.tipo) === 'CONSULTA' ? 'consulta' : 'reclamo'
    return NextResponse.json(
      {
        radicado: r.code,
        vence: fechaLegal(r.dueAt),
        mensaje: d.correo
          ? `Recibimos su ${clase}. Le enviamos el acuse de recibo a ${d.correo} y le responderemos por ese medio.`
          : `Recibimos su ${clase}. Le responderemos al teléfono que nos indicó.`,
      },
      { status: 201 },
    )
  } catch (e) {
    return serverError('Error radicando solicitud de datos personales', e)
  }
}
