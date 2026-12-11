import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { parseBody, reqText } from '@/lib/api'
import { voidEntry } from '@/lib/contabilidad/asientos'
import { handleAccountingError } from '@/lib/contabilidad/http'

export const dynamic = 'force-dynamic'

/** Anula una nota contable manual (accounting.manage). Queda visible como ANULADO, no se borra. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('accounting.manage')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, z.object({ reason: reqText('El motivo', 300, 5) }))
  if (!body.ok) return body.response
  try {
    const e = await prisma.$transaction((tx) => voidEntry(tx, id, body.data.reason))
    await audit(g.user, 'ANULAR_COMPROBANTE', 'JournalEntry', id, { tipo: e.type, numero: e.number, motivo: body.data.reason })
    return NextResponse.json({ message: `Comprobante ${e.type}-${e.number} anulado.` })
  } catch (e) {
    return handleAccountingError('Error anulando comprobante', e)
  }
}
