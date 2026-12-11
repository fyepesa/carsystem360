import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api'
import { fechaLegal, radicarSolicitud } from '@/lib/habeas'
import { CANALES_SOLICITUD, DOCUMENTOS_TITULAR, RELACIONES, TIPOS_SOLICITUD, type TipoSolicitud } from '@/lib/privacidad-rules'

export const dynamic = 'force-dynamic'

const schema = z.object({
  tipo: z.enum(Object.keys(TIPOS_SOLICITUD) as [TipoSolicitud, ...TipoSolicitud[]], { error: 'Seleccione el tipo de solicitud.' }),
  canal: z.enum(CANALES_SOLICITUD, { error: 'Seleccione el canal de recepción.' }),
  customerId: optText(40),
  nombre: reqText('El nombre del titular', 120, 3),
  tipoDocumento: z.enum(DOCUMENTOS_TITULAR, { error: 'Seleccione el tipo de documento.' }),
  documento: z.string({ error: 'El documento es obligatorio.' }).trim().regex(/^[0-9A-Za-z-]{4,20}$/, { message: 'Documento sin puntos, de 4 a 20 caracteres.' }),
  correo: z.string().trim().toLowerCase().email({ message: 'Correo electrónico inválido.' }).max(120).optional(),
  telefono: optText(20),
  relacion: z.enum(Object.keys(RELACIONES) as [string, ...string[]]).default('TITULAR'),
  descripcion: reqText('El detalle', 1500, 10),
})

/** Registra una consulta o reclamo recibido por otro canal (correo, mostrador, teléfono…). */
export async function POST(req: Request) {
  const g = await apiGuard('pqr.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  if (!d.correo && !d.telefono) return badRequest('Indique un correo o un teléfono para responder al titular.')
  try {
    if (d.customerId) {
      const c = await prisma.customer.findFirst({ where: { id: d.customerId, deletedAt: null }, select: { id: true } })
      if (!c) return badRequest('El cliente seleccionado no existe.', 404)
    }
    const r = await radicarSolicitud({ ...d, customerId: d.customerId ?? null }, { id: g.user.id, name: g.user.name ?? null })
    await audit(g.user, 'RADICAR_HABEAS', 'HabeasRequest', r.id, { codigo: r.code, tipo: d.tipo, canal: d.canal })
    return NextResponse.json({ message: `Solicitud ${r.code} radicada. Vence el ${fechaLegal(r.dueAt)}.` }, { status: 201 })
  } catch (e) {
    return serverError('Error radicando solicitud de datos personales', e)
  }
}
