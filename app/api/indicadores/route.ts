import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { apiGuard } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { serverError } from '@/lib/api'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { getKpis } from '@/lib/kpis'
import { PRINCIPAL, runAsCompany } from '@/lib/plataforma/tenancy'

export const dynamic = 'force-dynamic'

/** Acceso de solo lectura para Power BI: clave en BI_READONLY_TOKEN, enviada como «Authorization: Bearer …» o ?clave=. */
function tokenOk(req: Request): boolean {
  const expected = process.env.BI_READONLY_TOKEN
  if (!expected || expected.length < 24) return false
  const url = new URL(req.url)
  const given = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? url.searchParams.get('clave') ?? ''
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Indicadores (solo lectura). Sesión con bi.view, o clave de Power BI.
 * ?formato=tabla      → una fila por indicador (para el conector Web de Power BI)
 * ?formato=detalle    → una fila por segmento, campaña o versión A/B
 * ?formato=cotizaciones → cotizaciones sin datos personales, para análisis propio en Power BI
 * sin formato         → JSON completo para la página del tablero
 */
export async function GET(req: Request) {
  const rl = rateLimit(`kpi:${clientIp(req)}`, 60, 60_000)
  if (!rl.ok) return NextResponse.json({ error: 'Demasiadas consultas. Intente en un minuto.' }, { status: 429 })
  const formato = new URL(req.url).searchParams.get('formato')
  // La clave de Power BI es de la empresa principal: nunca lee otra empresa, aunque la petición llegue por /e/<slug>.
  if (tokenOk(req)) return runAsCompany(PRINCIPAL, () => responder(formato))
  const g = await apiGuard('bi.view')
  if (!g.ok) return g.response
  return responder(formato)
}

async function responder(formato: string | null): Promise<NextResponse> {
  try {
    if (formato === 'cotizaciones') {
      const rows = await prisma.quotation.findMany({
        where: { deletedAt: null },
        orderBy: { date: 'asc' },
        select: {
          number: true, date: true, channel: true, status: true, responseHours: true, isHistorical: true, sourceFile: true,
          lossReason: true, subtotal: true, total: true, customer: { select: { type: true } },
        },
      })
      return NextResponse.json(rows.map((q) => ({
        numero: q.number, fecha: q.date.toISOString().slice(0, 10), canal: q.channel, estado: q.status,
        horas_respuesta: q.responseHours === null ? null : Number(q.responseHours), periodo: q.isHistorical ? 'Línea base' : 'MVP',
        automatica: q.sourceFile === 'auto', tipo_cliente: q.customer?.type ?? null, motivo_perdida: q.lossReason,
        subtotal: Number(q.subtotal), total: Number(q.total),
      })))
    }

    const kpis = await getKpis()
    if (formato === 'tabla') {
      return NextResponse.json(kpis.map((k, i) => ({
        orden: i + 1, indicador: k.id, nombre: k.nombre, unidad: k.unidad, sentido: k.sentido,
        linea_base: k.lineaBase, meta: k.meta, actual: k.actual, estado: k.estado, casos: k.n, responsable_meta: k.responsableMeta,
      })))
    }
    if (formato === 'detalle') {
      return NextResponse.json(kpis.flatMap((k) => k.detalle.map((d) => ({
        indicador: k.id, nombre: k.nombre, unidad: k.unidad, etiqueta: d.etiqueta, linea_base: d.lineaBase, actual: d.actual, casos: d.n,
      }))))
    }
    return NextResponse.json({ generadoEn: new Date().toISOString(), indicadores: kpis })
  } catch (e) {
    return serverError('Error calculando indicadores', e)
  }
}
