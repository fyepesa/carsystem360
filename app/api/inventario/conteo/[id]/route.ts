import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { apiGuard, audit } from '@/lib/authz'
import { hasPermission } from '@/lib/rbac'
import { badRequest, parseBody, reqText, serverError } from '@/lib/api'

export const dynamic = 'force-dynamic'

const schema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('investigar'), note: reqText('La nota de investigación', 500, 5) }),
  z.object({
    action: z.literal('resolver'),
    decision: z.enum(['JUSTIFICADA', 'AJUSTE_AUTORIZADO'], { error: 'Seleccione la decisión.' }),
    note: reqText('La justificación', 500, 5),
  }),
], { error: 'Acción no válida.' })

class CountError extends Error {}

/**
 * Gestión de una diferencia del conteo físico. El inventario NUNCA se ajusta solo:
 * - investigar (inventory.count: Bodega/Administrador) → EN_INVESTIGACION, sin tocar stock.
 * - resolver (inventory.adjust_approve: Gerencia/Administrador) → JUSTIFICADA (sin cambio) o
 *   AJUSTE_AUTORIZADO (aplica la diferencia físico − sistema con un movimiento de ajuste).
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('inventory.view')
  if (!g.ok) return g.response
  const { id } = await params
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  const needed = d.action === 'investigar' ? 'inventory.count' : 'inventory.adjust_approve'
  if (!hasPermission(g.user.role, needed)) {
    return NextResponse.json({ error: 'No tiene permiso para realizar esta acción.' }, { status: 403 })
  }

  try {
    const out = await prisma.$transaction(async (tx) => {
      const line = await tx.inventoryCountLine.findUnique({
        where: { id },
        select: { id: true, status: true, difference: true, systemQty: true, physicalQty: true, countId: true, resolutionNote: true, product: { select: { id: true, sku: true } } },
      })
      if (!line) throw new CountError('La línea de conteo no existe.')
      const stamp = new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' })

      if (d.action === 'investigar') {
        if (line.status !== 'PENDIENTE_INVESTIGACION') throw new CountError('Solo se puede iniciar la investigación de una diferencia pendiente.')
        await tx.inventoryCountLine.update({
          where: { id },
          data: { status: 'EN_INVESTIGACION', resolutionNote: `[${stamp} · ${g.user.name}] Investigación: ${d.note}` },
        })
        return { line, message: `Diferencia de ${line.product.sku} marcada en investigación.` }
      }

      if (line.status !== 'PENDIENTE_INVESTIGACION' && line.status !== 'EN_INVESTIGACION') {
        throw new CountError('Esta diferencia ya fue resuelta.')
      }
      const prev = line.resolutionNote ? `${line.resolutionNote}\n` : ''
      let message = `Diferencia de ${line.product.sku} justificada. El stock no cambia.`
      if (d.decision === 'AJUSTE_AUTORIZADO' && line.difference !== 0) {
        const updated = await tx.product.update({
          where: { id: line.product.id },
          data: { stockOnHand: { increment: line.difference } },
          select: { stockOnHand: true, stockReserved: true },
        })
        if (updated.stockOnHand < 0 || updated.stockOnHand < updated.stockReserved) {
          throw new CountError(`El ajuste dejaría el stock de ${line.product.sku} por debajo de lo reservado o en negativo. Revise los movimientos posteriores al conteo.`)
        }
        await tx.inventoryMovement.create({
          data: {
            productId: line.product.id,
            type: line.difference > 0 ? 'AJUSTE_POSITIVO' : 'AJUSTE_NEGATIVO',
            quantity: Math.abs(line.difference),
            onHandAfter: updated.stockOnHand,
            reservedAfter: updated.stockReserved,
            reason: `Ajuste autorizado por conteo físico: ${d.note}`,
            documentRef: `CONTEO-LINEA-${line.id}`,
            userId: g.user.id,
            sourceFile: 'crm',
          },
        })
        message = `Ajuste autorizado: ${line.product.sku} ${line.difference > 0 ? '+' : ''}${line.difference} u. Stock actual: ${updated.stockOnHand}.`
      }
      await tx.inventoryCountLine.update({
        where: { id },
        data: {
          status: d.decision,
          resolutionNote: `${prev}[${stamp} · ${g.user.name}] ${d.decision === 'JUSTIFICADA' ? 'Justificada' : 'Ajuste autorizado'}: ${d.note}`,
          resolvedById: g.user.id,
          resolvedAt: new Date(),
        },
      })
      const open = await tx.inventoryCountLine.count({
        where: { countId: line.countId, status: { in: ['PENDIENTE_INVESTIGACION', 'EN_INVESTIGACION'] } },
      })
      if (open === 0) await tx.inventoryCount.update({ where: { id: line.countId }, data: { status: 'CERRADO' } })
      return { line, message }
    })
    await audit(g.user, d.action === 'investigar' ? 'INVESTIGAR_DIFERENCIA' : `RESOLVER_DIFERENCIA_${d.decision}`, 'InventoryCountLine', id, {
      sku: out.line.product.sku,
      sistema: out.line.systemQty,
      fisico: out.line.physicalQty,
      diferencia: out.line.difference,
      nota: d.note,
    })
    return NextResponse.json({ message: out.message })
  } catch (e) {
    if (e instanceof CountError) return badRequest(e.message, 409)
    return serverError('Error gestionando diferencia de conteo', e)
  }
}
