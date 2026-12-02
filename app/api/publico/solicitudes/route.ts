import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { audit } from '@/lib/authz'
import { badRequest, nextCode, optText, parseBody, reqText, serverError, withCodeRetry } from '@/lib/api'
import { computeLines } from '@/lib/pricing'
import { responseHours, validUntilFrom } from '@/lib/price-rules'
import { minMarginPct, quoteValidityDays } from '@/lib/settings'
import { notifyMake } from '@/lib/notify'
import { clientIp, rateLimit } from '@/lib/rate-limit'
import { SOLICITUD_CHANNELS } from '@/lib/catalogs'
import { analyzeInteraction } from '@/lib/ai-inbox'
import { launchOffer, processReminders, segmentDiscounts } from '@/lib/marketing'
import { autoDiscount, offerActive } from '@/lib/marketing-rules'

export const dynamic = 'force-dynamic'

const schema = z.object({
  nombre: reqText('El nombre', 120, 3),
  telefono: z.string({ error: 'El teléfono es obligatorio.' }).trim().regex(/^[0-9 +()-]{7,20}$/, { message: 'Teléfono inválido (7 a 20 dígitos).' }),
  correo: z.string({ error: 'El correo es obligatorio.' }).trim().toLowerCase().email({ message: 'Correo electrónico inválido.' }).max(120),
  tipoCliente: z.enum(['TALLER', 'PARTICULAR'], { error: 'Seleccione el tipo de cliente.' }),
  canal: z.enum(SOLICITUD_CHANNELS, { error: 'Seleccione el canal.' }),
  sku: z.string({ error: 'Seleccione la referencia.' }).trim().toUpperCase().regex(/^[A-Z]{2}-\d{3}$/, { message: 'Referencia inválida.' }),
  cantidad: z.coerce.number({ error: 'Cantidad inválida.' }).int({ message: 'La cantidad debe ser entera.' }).min(1, { message: 'La cantidad mínima es 1.' }).max(50, { message: 'Para más de 50 unidades contacte a un asesor.' }),
  vehiculo: optText(120),
  mensaje: optText(500),
  campana: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,20}$/, { message: 'Código de campaña inválido.' }).optional().or(z.literal('').transform(() => undefined)),
  // Ley 1581 de 2012: autorización de tratamiento obligatoria y autorización de seguimiento comercial separada.
  autorizaDatos: z.literal(true, { error: 'Debe autorizar el tratamiento de sus datos personales (Ley 1581 de 2012).' }),
  autorizaSeguimiento: z.boolean().default(false),
  // Campo trampa para bots: debe llegar vacío.
  sitio: z.string().max(0, { message: 'Solicitud inválida.' }).optional(),
})

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')

class FlowError extends Error {}

/**
 * Solicitud pública de cotización (sin sesión).
 * - Con existencias: la API calcula precio (catálogo) y vigencia, registra la hora, crea la cotización ENVIADA
 *   y avisa a Make para que envíe el correo en segundos.
 * - Sin existencias: queda ABIERTA en la bandeja del asesor.
 */
export async function POST(req: Request) {
  const receivedAt = new Date()
  const ip = clientIp(req)
  const rl = rateLimit(`solicitud:${ip}`, 5, 10 * 60_000)
  if (!rl.ok) return NextResponse.json({ error: `Demasiadas solicitudes. Intente de nuevo en ${Math.ceil(rl.retryAfterSec / 60)} min.` }, { status: 429 })

  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data

  try {
    const product = await prisma.product.findFirst({
      where: { sku: d.sku, deletedAt: null, active: true, published: true },
      select: { id: true, sku: true, name: true, stockOnHand: true, stockReserved: true, price: true, cost: true },
    })
    if (!product) return badRequest('La referencia no está disponible en el catálogo.', 404)

    // Código de campaña del enlace (?c=WA-CMP01): se asocia si coincide con una campaña registrada.
    let campaign: { id: string; code: string } | null = null
    if (d.campana) {
      const all = await prisma.campaign.findMany({ select: { id: true, code: true, utmCampaign: true } })
      const target = norm(d.campana)
      const hit = all.find((c) => norm(c.code) === target || (c.utmCampaign && norm(c.utmCampaign) === target) || target.endsWith(norm(c.code)))
      campaign = hit ? { id: hit.id, code: hit.code } : null
    }

    const [validDays, minMargin, segments, offer] = await Promise.all([quoteValidityDays(), minMarginPct(), segmentDiscounts(), launchOffer()])
    const activeOffer = offerActive(offer, receivedAt) ? offer : null
    const available = product.stockOnHand - product.stockReserved
    const auto = available >= d.cantidad
    const consent = d.autorizaSeguimiento ? 'Seguimiento comercial: autorizado' : 'Seguimiento comercial: no autorizado'

    const result = await withCodeRetry(() =>
      prisma.$transaction(async (tx) => {
        // Cliente: se reutiliza por correo o teléfono; si no existe se crea con la autorización registrada.
        const phoneDigits = d.telefono.replace(/\D/g, '')
        let customer = await tx.customer.findFirst({
          where: { deletedAt: null, OR: [{ email: d.correo }, { phone: d.telefono }, { phone: phoneDigits }] },
          select: { id: true, code: true, name: true, type: true },
        })
        if (customer) {
          await tx.customer.update({ where: { id: customer.id }, data: { dataConsent: 'Sí', commPreferences: consent, preferredChannel: d.canal, email: d.correo } })
        } else {
          const codes = await tx.customer.findMany({ select: { code: true } })
          customer = await tx.customer.create({
            data: {
              code: nextCode(codes.map((c) => c.code), 'C', 3), name: d.nombre, type: d.tipoCliente, contactName: d.nombre,
              email: d.correo, phone: d.telefono, preferredChannel: d.canal, acquisitionChannel: campaign ? `Campaña ${campaign.code}` : 'Formulario web',
              dataConsent: 'Sí', commPreferences: consent, registeredAt: receivedAt, sourceFile: 'publico',
            },
            select: { id: true, code: true, name: true, type: true },
          })
        }

        const interCodes = await tx.interaction.findMany({ select: { code: true } })
        const interactionCode = nextCode(interCodes.map((c) => c.code), 'I', 4)

        if (!auto) {
          const interaction = await tx.interaction.create({
            data: {
              code: interactionCode, occurredAt: receivedAt, channel: d.canal, customerId: customer.id,
              contactOrigin: campaign ? 'Campaña' : 'Formulario web', campaignId: campaign?.id ?? null,
              reason: 'Solicitud de cotización', productId: product.id, status: 'ABIERTA',
              result: 'Sin existencias suficientes: pendiente de asesor',
              notes: [`${d.cantidad} × ${product.sku}`, d.vehiculo && `Vehículo: ${d.vehiculo}`, d.mensaje].filter(Boolean).join(' · '),
              tags: d.campana ? `campana:${d.campana}` : null, sourceFile: 'publico',
            },
            select: { id: true, code: true },
          })
          await tx.lead.create({
            data: {
              name: d.nombre, phone: d.telefono, email: d.correo, channel: d.canal, source: 'formulario_web',
              utmCampaign: d.campana ?? null, campaignId: campaign?.id ?? null, message: d.mensaje ?? null,
              vehicle: d.vehiculo ?? null, productSku: product.sku, status: 'NUEVO', customerId: customer.id,
            },
          })
          if (campaign) await tx.campaignAttribution.create({ data: { campaignId: campaign.id, interactionId: interaction.id, customerId: customer.id, method: 'codigo_enlace' } })
          for (const role of ['ASESOR', 'COORDINACION']) {
            await tx.notification.create({
              data: { roleCode: role, type: 'SOLICITUD_SIN_EXISTENCIAS', title: `Solicitud ${interaction.code} sin existencias`, message: `${customer.name} pide ${d.cantidad} × ${product.sku}. Disponible: ${Math.max(0, available)}.`, link: '/admin/bandeja' },
            })
          }
          return { mode: 'ASESOR' as const, customer, interaction, quotation: null }
        }

        // Precio del catálogo + regla del segmento + oferta vigente, sin bajar del margen mínimo.
        const segmentPct = customer.type === 'TALLER' ? segments.TALLER : segments.PARTICULAR
        const disc = autoDiscount({
          listPrice: Number(product.price), cost: product.cost === null ? null : Number(product.cost), minMarginPct: minMargin,
          segmentPct, offerPct: activeOffer?.descuentoPct ?? 0,
        })
        const computed = await computeLines(tx, [{ productId: product.id, quantity: d.cantidad, unitPrice: 0, discountPct: disc.pct }], {
          mode: 'sale', withTax: true, allowDiscount: true, minMarginPct: minMargin,
        })
        if ('error' in computed) throw new FlowError(computed.error)
        const line = computed.lines[0]
        const sentAt = new Date()
        const validUntil = validUntilFrom(sentAt, validDays)
        const qCodes = await tx.quotation.findMany({ select: { number: true } })
        const quotation = await tx.quotation.create({
          data: {
            number: nextCode(qCodes.map((c) => c.number), 'COT-', 4), date: receivedAt, customerId: customer.id,
            channel: d.canal, status: 'ENVIADA', responseHours: responseHours(receivedAt, sentAt), validUntil,
            vehicleText: d.vehiculo ?? null, requestText: d.mensaje ?? null,
            subtotal: computed.subtotal, discount: computed.discount, tax: computed.tax, total: computed.total,
            notes: ['Respuesta automática de la API (con existencias).', disc.pct > 0 && `Descuento ${disc.pct} %: segmento ${segmentPct} %${activeOffer ? ` + ${activeOffer.nombre} (${activeOffer.codigo}) ${activeOffer.descuentoPct} %` : ''}${disc.limitadoPorMargen ? ' (limitado por el margen mínimo)' : ''}.`].filter(Boolean).join(' '), sourceFile: 'auto', sentAt, respondedAt: sentAt,
            items: { create: [{ productId: line.productId, description: line.description, quantity: line.quantity, unitPrice: line.unitPrice, discountPct: line.discountPct, lineTotal: line.lineTotal, compatibilityStatus: 'POR_CONFIRMAR', availableAtQuote: available }] },
            history: { create: [{ toStatus: 'ENVIADA', note: 'Precio y vigencia calculados y enviados automáticamente', userName: 'API (automática)' }] },
          },
          select: { id: true, number: true, total: true, subtotal: true, tax: true, discount: true, validUntil: true },
        })
        const minutes = Math.round((sentAt.getTime() - receivedAt.getTime()) / 60_000)
        const interaction = await tx.interaction.create({
          data: {
            code: interactionCode, occurredAt: receivedAt, channel: d.canal, customerId: customer.id,
            contactOrigin: campaign ? 'Campaña' : 'Formulario web', campaignId: campaign?.id ?? null,
            reason: 'Solicitud de cotización', quotationId: quotation.id, productId: product.id,
            firstResponseMinutes: minutes, priceSentMinutes: minutes, status: 'CERRADA',
            result: `Cotización ${quotation.number} enviada automáticamente`,
            notes: [d.vehiculo && `Vehículo: ${d.vehiculo}`, d.mensaje].filter(Boolean).join(' · ') || null,
            tags: d.campana ? `campana:${d.campana}` : null, sourceFile: 'publico',
          },
          select: { id: true, code: true },
        })
        await tx.lead.create({
          data: {
            name: d.nombre, phone: d.telefono, email: d.correo, channel: d.canal, source: 'formulario_web',
            utmCampaign: d.campana ?? null, campaignId: campaign?.id ?? null, message: d.mensaje ?? null,
            vehicle: d.vehiculo ?? null, productSku: product.sku, status: 'CONTACTADO', customerId: customer.id, quotationId: quotation.id,
          },
        })
        if (campaign) await tx.campaignAttribution.create({ data: { campaignId: campaign.id, interactionId: interaction.id, quotationId: quotation.id, customerId: customer.id, method: 'codigo_enlace' } })
        return { mode: 'AUTOMATICA' as const, customer, interaction, quotation, line, disc }
      }),
    )

    if (result.mode === 'ASESOR') {
      await notifyMake('solicitud.sin_existencias', result.interaction.code, {
        solicitud: result.interaction.code, cliente: result.customer.name, sku: product.sku, producto: product.name, cantidad: d.cantidad,
        canal: d.canal, destinatario: 'asesores',
      })
      // Clasificación con IA después de responder al cliente (no retrasa la respuesta).
      const interactionId = result.interaction.id
      after(async () => {
        try { await analyzeInteraction(interactionId) } catch (e) { console.error('No se pudo clasificar la solicitud', e) }
      })
      await audit(null, 'SOLICITUD_PUBLICA_A_ASESOR', 'Interaction', result.interaction.id, { codigo: result.interaction.code, sku: product.sku, cantidad: d.cantidad, campana: d.campana ?? null, ip })
      return NextResponse.json({
        modo: 'ASESOR', solicitud: result.interaction.code,
        mensaje: `Recibimos su solicitud ${result.interaction.code}. No tenemos ${d.cantidad} unidad(es) disponibles de ${product.sku} en este momento; un asesor le responderá por ${d.canal}.`,
      }, { status: 201 })
    }

    const q = result.quotation!
    const correo = await notifyMake('cotizacion.automatica', q.number, {
      cotizacion: q.number, para: d.correo, cliente: result.customer.name, canal: d.canal,
      sku: product.sku, producto: product.name, cantidad: d.cantidad, precioUnitario: result.line.unitPrice,
      descuentoPct: result.disc!.pct, oferta: activeOffer ? `${activeOffer.nombre} (${activeOffer.codigo})` : null, descuento: Number(q.discount),
      subtotal: Number(q.subtotal), iva: Number(q.tax), total: Number(q.total),
      vigenteHasta: q.validUntil?.toISOString().slice(0, 10), autorizaSeguimiento: d.autorizaSeguimiento,
    })
    // Seguimiento: aprovecha la petición para enviar los recordatorios que ya cumplieron el plazo.
    after(async () => {
      try { await processReminders() } catch (e) { console.error('No se pudieron procesar los recordatorios', e) }
    })
    await audit(null, 'COTIZACION_AUTOMATICA', 'Quotation', q.id, { numero: q.number, sku: product.sku, cantidad: d.cantidad, total: Number(q.total), correo, campana: d.campana ?? null, ip })
    return NextResponse.json({
      modo: 'AUTOMATICA', cotizacion: q.number,
      producto: { sku: product.sku, nombre: product.name }, cantidad: d.cantidad,
      precioUnitario: result.line.unitPrice, descuentoPct: result.disc!.pct, descuento: Number(q.discount),
      oferta: activeOffer ? { codigo: activeOffer.codigo, nombre: activeOffer.nombre, descuentoPct: activeOffer.descuentoPct, hasta: activeOffer.hasta } : null,
      subtotal: Number(q.subtotal), iva: Number(q.tax), total: Number(q.total),
      vigenteHasta: q.validUntil, recibidaEn: receivedAt, respondidaEn: new Date(),
      correo: correo === 'ENVIADO' ? 'enviado' : correo === 'NO_CONFIGURADO' ? 'no_configurado' : 'error',
      mensaje: `Cotización ${q.number} lista. ${correo === 'ENVIADO' ? `Le enviamos el detalle a ${d.correo}.` : 'Guarde este número; un asesor le confirmará por su canal.'}`,
    }, { status: 201 })
  } catch (e) {
    if (e instanceof FlowError) return badRequest(e.message, 409)
    return serverError('Error procesando solicitud pública', e)
  }
}
