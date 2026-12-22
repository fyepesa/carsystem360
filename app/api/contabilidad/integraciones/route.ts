import { NextResponse } from 'next/server'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, parseBody, serverError } from '@/lib/api'
import { ALEGRA_KEY, alegraOptions, saveJson } from '@/lib/contabilidad/config'
import { toNumber } from '@/lib/contabilidad/asientos'
import { connectorFor } from '@/lib/integraciones/software-contable'
import { integrationEnv } from '@/lib/plataforma/tenancy'

export const dynamic = 'force-dynamic'

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('enviar'), connector: z.enum(['siigo', 'alegra']), entryId: z.string().min(5) }),
  z.object({
    action: z.literal('mapeo_alegra'),
    // Una línea por cuenta: «130505=5» (código PUC = id de la cuenta en Alegra)
    mapping: z.string().max(5000),
    numberTemplateId: z.coerce.number().int().positive().optional(),
  }),
])

/** Envía un comprobante a Siigo o Alegra (o lo deja preparado si no hay credenciales) y guarda el mapeo de Alegra. */
export async function POST(req: Request) {
  const g = await apiGuard('accounting.manage')
  if (!g.ok) return g.response
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  try {
    if (d.action === 'mapeo_alegra') {
      const accountMap: Record<string, number> = {}
      for (const raw of d.mapping.split(/\r?\n/)) {
        const line = raw.trim()
        if (!line) continue
        const m = line.match(/^(\d{4,10})\s*=\s*(\d+)$/)
        if (!m) return badRequest(`Línea inválida: «${line}». Use código=id, p. ej. 130505=5.`)
        accountMap[m[1]] = Number(m[2])
      }
      await saveJson(ALEGRA_KEY, { accountMap, numberTemplateId: d.numberTemplateId }, 'Mapeo de cuentas PUC → Alegra')
      await audit(g.user, 'MAPEO_ALEGRA', 'SystemSetting', ALEGRA_KEY, { cuentas: Object.keys(accountMap).length })
      return NextResponse.json({ message: `Mapeo guardado: ${Object.keys(accountMap).length} cuenta(s).` })
    }
    const e = await prisma.journalEntry.findUnique({
      where: { id: d.entryId },
      include: { lines: { include: { account: { select: { code: true } }, thirdParty: { select: { documentNumber: true } } } } },
    })
    if (!e) return badRequest('El comprobante no existe.', 404)
    if (e.status !== 'CONTABILIZADO') return badRequest('Solo se envían comprobantes contabilizados.')
    const c = connectorFor(d.connector, await integrationEnv())!
    const opts = d.connector === 'alegra' ? await alegraOptions() : undefined
    const r = await c.push(
      { type: e.type, number: e.number, date: e.date, description: e.description, documentRef: e.documentRef, lines: e.lines.map((l) => ({ accountCode: l.account.code, debit: toNumber(l.debit), credit: toNumber(l.credit), description: l.description, thirdPartyDocument: l.thirdParty?.documentNumber ?? null })) },
      opts,
    )
    await prisma.integrationEvent.create({ data: { provider: d.connector, eventType: 'COMPROBANTE', status: r.ok ? (r.mode === 'enviado' ? 'ENVIADO' : 'PREPARADO') : 'ERROR', reference: `${e.type}-${e.number}`, payload: { message: r.message, ref: r.ref ?? null, carga: r.payload } as Prisma.InputJsonValue } })
    await audit(g.user, 'ENVIAR_COMPROBANTE', 'JournalEntry', e.id, { destino: d.connector, resultado: r.message })
    return r.ok ? NextResponse.json({ message: r.message }) : badRequest(r.message, 502)
  } catch (e) {
    return serverError('Error en la integración contable', e)
  }
}
