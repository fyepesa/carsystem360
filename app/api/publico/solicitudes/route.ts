import { NextResponse, after } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/db'
import { audit } from '@/lib/authz'
import { badRequest, optText, parseBody, reqText, serverError, withCodeRetry } from '@/lib/api'
import { nextSerial } from '@/lib/consecutivos'
import { computeLines } from '@/lib/pricing'
import { responseHours, validUntilFrom } from '@/lib/price-rules'
import { minMarginPct, quoteValidityDays } from '@/lib/settings'
import { deliverEmail, internalRecipients } from '@/lib/email'
import { avisoInternoEmail, cotizacionEmail } from '@/lib/email-templates'
import { appUrl, publicBase } from '@/lib/marketing'
import { clientIp, sharedRateLimit } from '@/lib/rate-limit'
import { SOLICITUD_CHANNELS } from '@/lib/catalogs'
import { analyzeInteraction } from '@/lib/ai-inbox'
import { launchOffer, processReminders, segmentDiscounts } from '@/lib/marketing'
import { autoDiscount, offerActive } from '@/lib/marketing-rules'
import { withConsent } from '@/lib/email-marketing-rules'
import { recordConsent, requestMeta } from '@/lib/privacidad'
import { MAX_CANTIDAD, MAX_LINEAS, detailHtml, detailText, linesSummary, matchPublicCustomer, mergeLines, splitByStock, type QuotedLine } from '@/lib/request-rules'

export const dynamic = 'force-dynamic'

const skuSchema = z.string({ error: 'Seleccione la referencia.' }).trim().toUpperCase().regex(/^[A-Z]{2}-\d{3}$/, { message: 'Referencia inválida.' })
const qtySchema = z.coerce.number({ error: 'Cantidad inválida.' }).int({ message: 'La cantidad debe ser entera.' }).min(1, { message: 'La cantidad mínima es 1.' }).max(MAX_CANTIDAD, { message: `Para más de ${MAX_CANTIDAD} unidades contacte a un asesor.` })

/** Un solo producto (sku + cantidad, formato anterior) se convierte en items. */
function toItems(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw
  const r = raw as Record<string, unknown>
  if (r.items === undefined && r.sku !== undefined) return { ...r, items: [{ sku: r.sku, cantidad: r.cantidad ?? 1 }] }
  return r
}

const schema = z.preprocess(toItems, z.object({
  nombre: reqText('El nombre', 120, 3),
  telefono: z.string({ error: 'El teléfono es obligatorio.' }).trim().regex(/^[0-9 +()-]{7,20}$/, { message: 'Teléfono inválido (7 a 20 dígitos).' }),
  correo: z.string({ error: 'El correo es obligatorio.' }).trim().toLowerCase().email({ message: 'Correo electrónico inválido.' }).max(120),
  tipoCliente: z.enum(['TALLER', 'PARTICULAR'], { error: 'Seleccione el tipo de cliente.' }),
  canal: z.enum(SOLICITUD_CHANNELS, { error: 'Seleccione el canal.' }),
  // Varios productos en una sola solicitud. Por compatibilidad también se acepta sku + cantidad (un solo producto).
  items: z.array(z.object({
    sku: skuSchema,
    cantidad: qtySchema,
  }), { error: 'Agregue al menos un producto.' }).min(1, { message: 'Agregue al menos un producto.' }).max(MAX_LINEAS, { message: `Máximo ${MAX_LINEAS} productos por solicitud.` }),
  vehiculo: optText(120),
  mensaje: optText(500),
  campana: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,20}$/, { message: 'Código de campaña inválido.' }).optional().or(z.literal('').transform(() => undefined)),
  // Ley 1581 de 2012: autorización de tratamiento obligatoria y autorización de seguimiento comercial separada.
  autorizaDatos: z.literal(true, { error: 'Debe autorizar el tratamiento de sus datos personales (Ley 1581 de 2012).' }),
  autorizaSeguimiento: z.boolean().default(false),
  // Finalidad aparte: recibir ofertas y promociones por correo (e-mail marketing).
  autorizaPromociones: z.boolean().default(false),
  // Campo trampa para bots: debe llegar vacío.
  sitio: z.string().max(0, { message: 'Solicitud inválida.' }).optional(),
}))

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '')

class FlowError extends Error {}

/**
 * Solicitud pública de cotización (sin sesión), con uno o varios productos.
 * - Líneas con existencias: la API calcula precio (catálogo) y vigencia, registra la hora, crea UNA cotización
 *   ENVIADA con todas esas líneas y envía el correo en segundos (Resend, o Make como respaldo).
 * - Líneas sin existencias suficientes: quedan juntas en UNA solicitud ABIERTA en la bandeja del asesor.
 * - Si hay de ambas, se hacen las dos cosas (modo MIXTA).
 */
export async function POST(req: Request) {
  const receivedAt = new Date()
  const ip = clientIp(req)
  const meta = requestMeta(req)
  const rl = await sharedRateLimit(`solicitud:${ip}`, 5, 10 * 60_000)
  if (!rl.ok) return NextResponse.json({ error: `Demasiadas solicitudes. Intente de nuevo en ${Math.ceil(rl.retryAfterSec / 60)} min.` }, { status: 429 })

  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  const d = body.data
  const lines = mergeLines(d.items)
  if (lines.some((l) => l.cantidad > MAX_CANTIDAD)) return badRequest(`Para más de ${MAX_CANTIDAD} unidades de una referencia contacte a un asesor.`)

  try {
    const products = await prisma.product.findMany({
      where: { sku: { in: lines.map((l) => l.sku) }, deletedAt: null, active: true, published: true },
      select: { id: true, sku: true, name: true, stockOnHand: true, stockReserved: true, price: true, cost: true },
    })
    const bySku = new Map(products.map((p) => [p.sku, p]))
    const missing = lines.filter((l) => !bySku.has(l.sku)).map((l) => l.sku)
    if (missing.length) return badRequest(`${missing.length === 1 ? 'La referencia' : 'Las referencias'} ${missing.join(', ')} no ${missing.length === 1 ? 'está disponible' : 'están disponibles'} en el catálogo.`, 404)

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
    const stock = new Map(products.map((p) => [p.sku, p.stockOnHand - p.stockReserved]))
    const split = splitByStock(lines, stock)
    const consentNote = `formulario web ${receivedAt.toISOString().slice(0, 10)}`
    // Cada finalidad en su cláusula. Dejar la casilla de promociones sin marcar no retira una autorización previa.
    const prefsFor = (prev: string | null) => {
      let p = withConsent(prev, 'seguimiento', d.autorizaSeguimiento ? 'autorizado' : 'no autorizado')
      if (d.autorizaPromociones) p = withConsent(p, 'promociones', 'autorizado', consentNote)
      return p
    }
    const allSkus = lines.map((l) => l.sku).join(', ')

    const result = await withCodeRetry(() =>
      prisma.$transaction(async (tx) => {
        // Cliente: se reutiliza por correo, o por teléfono solo si esa ficha no tiene correo. El formulario es público:
        // con el teléfono de otra persona no se puede cambiar su correo ni recibir sus cotizaciones y recordatorios.
        const phoneDigits = d.telefono.replace(/\D/g, '')
        const candidates = await tx.customer.findMany({
          where: { deletedAt: null, OR: [{ email: d.correo }, { phone: d.telefono }, { phone: phoneDigits }] },
          orderBy: { registeredAt: 'asc' },
          select: { id: true, code: true, name: true, type: true, email: true, commPreferences: true },
        })
        let customer = matchPublicCustomer(candidates, d.correo)
        if (customer) {
          await tx.customer.update({ where: { id: customer.id }, data: { dataConsent: 'Sí', commPreferences: prefsFor(customer.commPreferences), preferredChannel: d.canal, email: d.correo } })
        } else {
          customer = await tx.customer.create({
            data: {
              code: await nextSerial(tx, 'cliente'), name: d.nombre, type: d.tipoCliente, contactName: d.nombre,
              email: d.correo, phone: d.telefono, preferredChannel: d.canal, acquisitionChannel: campaign ? `Campaña ${campaign.code}` : 'Formulario web',
              dataConsent: 'Sí', commPreferences: prefsFor(null), registeredAt: receivedAt, sourceFile: 'publico',
            },
            select: { id: true, code: true, name: true, type: true, email: true, commPreferences: true },
          })
        }

        // Registro de autorizaciones (Ley 1581): fecha, finalidad, versión de la política, IP y navegador.
        const consent = { customerId: customer.id, channel: 'Formulario web (solicitud de cotización)', ...meta, recordedBy: { name: d.nombre } }
        await recordConsent(tx, { ...consent, purpose: 'TRATAMIENTO', status: 'OTORGADA', evidence: 'Casilla obligatoria de tratamiento de datos' })
        await recordConsent(tx, { ...consent, purpose: 'SEGUIMIENTO', status: d.autorizaSeguimiento ? 'OTORGADA' : 'NEGADA', evidence: d.autorizaSeguimiento ? 'Casilla de seguimiento marcada' : 'Casilla de seguimiento sin marcar' })
        if (d.autorizaPromociones) await recordConsent(tx, { ...consent, purpose: 'PROMOCIONES', status: 'OTORGADA', evidence: 'Casilla de promociones marcada' })

        const takeCode = () => nextSerial(tx, 'interaccion')

        // ── Líneas sin existencias: una solicitud abierta para el asesor ──
        let advisor: { id: string; code: string } | null = null
        if (split.asesor.length) {
          const first = bySku.get(split.asesor[0].sku)!
          advisor = await tx.interaction.create({
            data: {
              code: await takeCode(), occurredAt: receivedAt, channel: d.canal, customerId: customer.id,
              contactOrigin: campaign ? 'Campaña' : 'Formulario web', campaignId: campaign?.id ?? null,
              reason: 'Solicitud de cotización', productId: first.id, status: 'ABIERTA',
              result: 'Sin existencias suficientes: pendiente de asesor',
              // Formato que lee la bandeja: "N × SKU + N × SKU · Vehículo: X · mensaje"
              notes: [linesSummary(split.asesor), d.vehiculo && `Vehículo: ${d.vehiculo}`, d.mensaje].filter(Boolean).join(' · '),
              tags: d.campana ? `campana:${d.campana}` : null, sourceFile: 'publico',
            },
            select: { id: true, code: true },
          })
          if (campaign) await tx.campaignAttribution.create({ data: { campaignId: campaign.id, interactionId: advisor.id, customerId: customer.id, method: 'codigo_enlace' } })
          const detalle = split.asesor.map((l) => `${l.cantidad} × ${l.sku} (disponible ${l.disponible})`).join(', ')
          for (const role of ['ASESOR', 'COORDINACION']) {
            await tx.notification.create({
              data: { roleCode: role, type: 'SOLICITUD_SIN_EXISTENCIAS', title: `Solicitud ${advisor.code} sin existencias`, message: `${customer.name} pide ${detalle}.`, link: '/admin/atencion?vista=bandeja' },
            })
          }
        }

        // ── Líneas con existencias: una cotización automática con todas ──
        let quotation: { id: string; number: string; total: unknown; subtotal: unknown; tax: unknown; discount: unknown; validUntil: Date | null } | null = null
        let quoted: (QuotedLine & { limitado: boolean })[] = []
        let segmentPct = 0
        if (split.auto.length) {
          // Precio del catálogo + regla del segmento + oferta vigente, sin bajar del margen mínimo (por línea).
          segmentPct = customer.type === 'TALLER' ? segments.TALLER : segments.PARTICULAR
          const discs = split.auto.map((l) => {
            const p = bySku.get(l.sku)!
            return autoDiscount({
              listPrice: Number(p.price), cost: p.cost === null ? null : Number(p.cost), minMarginPct: minMargin,
              segmentPct, offerPct: activeOffer?.descuentoPct ?? 0,
            })
          })
          const computed = await computeLines(tx, split.auto.map((l, i) => ({ productId: bySku.get(l.sku)!.id, quantity: l.cantidad, unitPrice: 0, discountPct: discs[i].pct })), {
            mode: 'sale', withTax: true, allowDiscount: true, minMarginPct: minMargin,
          })
          if ('error' in computed) throw new FlowError(computed.error)
          quoted = computed.lines.map((c, i) => ({
            sku: c.sku, producto: c.name, cantidad: c.quantity, precioUnitario: c.unitPrice, descuentoPct: c.discountPct, totalLinea: c.lineTotal, limitado: discs[i].limitadoPorMargen,
          }))
          const maxPct = Math.max(...discs.map((x) => x.pct))
          const sentAt = new Date()
          const validUntil = validUntilFrom(sentAt, validDays)
          quotation = await tx.quotation.create({
            data: {
              number: await nextSerial(tx, 'cotizacion'), date: receivedAt, customerId: customer.id,
              channel: d.canal, status: 'ENVIADA', responseHours: responseHours(receivedAt, sentAt), validUntil,
              vehicleText: d.vehiculo ?? null, requestText: d.mensaje ?? null,
              subtotal: computed.subtotal, discount: computed.discount, tax: computed.tax, total: computed.total,
              notes: [
                `Respuesta automática de la API (con existencias, ${computed.lines.length} línea(s)).`,
                maxPct > 0 && `Descuento: segmento ${segmentPct} %${activeOffer ? ` + ${activeOffer.nombre} (${activeOffer.codigo}) ${activeOffer.descuentoPct} %` : ''}${discs.some((x) => x.limitadoPorMargen) ? ' (limitado por el margen mínimo en ' + quoted.filter((q) => q.limitado).map((q) => q.sku).join(', ') + ')' : ''}.`,
                advisor && `Las referencias sin existencias quedaron en la solicitud ${advisor.code} para un asesor.`,
              ].filter(Boolean).join(' '),
              sourceFile: 'auto', sentAt, respondedAt: sentAt,
              items: {
                create: computed.lines.map((line) => ({
                  productId: line.productId, description: line.description, quantity: line.quantity, unitPrice: line.unitPrice, discountPct: line.discountPct,
                  lineTotal: line.lineTotal, compatibilityStatus: 'POR_CONFIRMAR', availableAtQuote: stock.get(line.sku) ?? 0,
                })),
              },
              history: { create: [{ toStatus: 'ENVIADA', note: 'Precio y vigencia calculados y enviados automáticamente', userName: 'API (automática)' }] },
            },
            select: { id: true, number: true, total: true, subtotal: true, tax: true, discount: true, validUntil: true },
          })
          const minutes = Math.round((sentAt.getTime() - receivedAt.getTime()) / 60_000)
          const interaction = await tx.interaction.create({
            data: {
              code: await takeCode(), occurredAt: receivedAt, channel: d.canal, customerId: customer.id,
              contactOrigin: campaign ? 'Campaña' : 'Formulario web', campaignId: campaign?.id ?? null,
              reason: 'Solicitud de cotización', quotationId: quotation.id, productId: computed.lines[0].productId,
              firstResponseMinutes: minutes, priceSentMinutes: minutes, status: 'CERRADA',
              result: `Cotización ${quotation.number} enviada automáticamente`,
              notes: [linesSummary(split.auto), d.vehiculo && `Vehículo: ${d.vehiculo}`, d.mensaje].filter(Boolean).join(' · ') || null,
              tags: d.campana ? `campana:${d.campana}` : null, sourceFile: 'publico',
            },
            select: { id: true },
          })
          if (campaign) await tx.campaignAttribution.create({ data: { campaignId: campaign.id, interactionId: interaction.id, quotationId: quotation.id, customerId: customer.id, method: 'codigo_enlace' } })
        }

        await tx.lead.create({
          data: {
            name: d.nombre, phone: d.telefono, email: d.correo, channel: d.canal, source: 'formulario_web',
            utmCampaign: d.campana ?? null, campaignId: campaign?.id ?? null, message: d.mensaje ?? null,
            vehicle: d.vehiculo ?? null, productSku: allSkus, status: quotation ? 'CONTACTADO' : 'NUEVO', customerId: customer.id, quotationId: quotation?.id ?? null,
          },
        })
        return { customer, advisor, quotation, quoted, segmentPct }
      }),
    )

    const { customer, advisor, quoted } = result
    const modo = result.quotation && advisor ? 'MIXTA' : result.quotation ? 'AUTOMATICA' : 'ASESOR'

    // ── Aviso a asesores (sin existencias) ──
    let pendientes: { solicitud: string; lineas: { sku: string; producto: string; cantidad: number; disponible: number }[] } | null = null
    if (advisor) {
      const lineas = split.asesor.map((l) => ({ sku: l.sku, producto: bySku.get(l.sku)!.name, cantidad: l.cantidad, disponible: l.disponible }))
      pendientes = { solicitud: advisor.code, lineas }
      const detalleTexto = lineas.map((l) => `${l.cantidad} × ${l.sku} ${l.producto} (disponible ${l.disponible})`).join('\n')
      const asesores = await internalRecipients('asesores')
      await deliverEmail('solicitud.sin_existencias', advisor.code,
        asesores.length ? avisoInternoEmail({
          para: asesores, asunto: `Solicitud ${advisor.code} sin existencias · ${customer.name}`,
          mensaje: `${customer.name} pidió por ${d.canal} referencias sin existencias suficientes:\n\n${detalleTexto}${result.quotation ? `\n\nEl resto quedó en la cotización automática ${result.quotation.number}.` : ''}\n\nRespóndale desde la bandeja del asesor.`,
          enlace: `${appUrl()}/admin/atencion?vista=bandeja`, boton: 'Abrir la bandeja',
        }) : null,
        {
          solicitud: advisor.code, cliente: customer.name,
          // Campos de un producto (compatibles con el escenario actual): con varios, se listan juntos.
          sku: lineas.map((l) => l.sku).join(', '), producto: lineas.map((l) => l.producto).join(', '),
          cantidad: lineas.reduce((s, l) => s + l.cantidad, 0),
          lineas, detalleTexto,
          cotizacionAutomatica: result.quotation?.number ?? null,
          canal: d.canal, destinatario: 'asesores',
        },
        `sin-existencias-${advisor.code}`,
      )
      // Clasificación con IA después de responder al cliente (no retrasa la respuesta).
      const interactionId = advisor.id
      after(async () => {
        try { await analyzeInteraction(interactionId) } catch (e) { console.error('No se pudo clasificar la solicitud', e) }
      })
      await audit(null, 'SOLICITUD_PUBLICA_A_ASESOR', 'Interaction', advisor.id, { codigo: advisor.code, lineas: split.asesor, campana: d.campana ?? null, ip })
    }

    if (!result.quotation) {
      const detalle = split.asesor.map((l) => `${l.cantidad} × ${l.sku}`).join(', ')
      return NextResponse.json({
        modo, solicitud: advisor!.code, pendientes,
        mensaje: `Recibimos su solicitud ${advisor!.code}. No tenemos existencias suficientes de ${detalle} en este momento; un asesor le responderá por ${d.canal}.`,
      }, { status: 201 })
    }

    // ── Cotización automática ──
    const q = result.quotation
    const unaLinea = quoted.length === 1 ? quoted[0] : null
    const maxPct = Math.max(...quoted.map((l) => l.descuentoPct))
    const lineas: QuotedLine[] = quoted.map((l) => ({ sku: l.sku, producto: l.producto, cantidad: l.cantidad, precioUnitario: l.precioUnitario, descuentoPct: l.descuentoPct, totalLinea: l.totalLinea }))
    const vigenteHasta = q.validUntil?.toISOString().slice(0, 10)
    const ofertaTexto = activeOffer ? `${activeOffer.nombre} (${activeOffer.codigo})` : null
    const pendientesAsesor = advisor ? { solicitud: advisor.code, detalle: split.asesor.map((l) => `${l.cantidad} × ${l.sku}`).join(', ') } : null
    const correo = await deliverEmail('cotizacion.automatica', q.number, cotizacionEmail({
      cotizacion: q.number, para: d.correo, cliente: d.nombre, canal: d.canal, lineas,
      subtotal: Number(q.subtotal), descuento: Number(q.discount), iva: Number(q.tax), total: Number(q.total),
      vigenteHasta, oferta: ofertaTexto, pendientesAsesor, enlace: `${await publicBase()}/catalogo`,
    }), {
      cotizacion: q.number, para: d.correo, cliente: d.nombre, canal: d.canal,
      // Campos de un producto (compatibles con el correo actual). Con varios productos: sku y producto listan todos,
      // cantidad suma las unidades y precioUnitario va vacío; use detalleTexto o detalleHtml en el correo.
      sku: lineas.map((l) => l.sku).join(', '), producto: unaLinea ? unaLinea.producto : lineas.map((l) => `${l.producto} (${l.cantidad})`).join(', '),
      cantidad: lineas.reduce((s, l) => s + l.cantidad, 0), precioUnitario: unaLinea ? unaLinea.precioUnitario : null,
      lineas, numeroLineas: lineas.length, detalleTexto: detailText(lineas), detalleHtml: detailHtml(lineas),
      descuentoPct: maxPct, oferta: ofertaTexto, descuento: Number(q.discount),
      subtotal: Number(q.subtotal), iva: Number(q.tax), total: Number(q.total),
      vigenteHasta, autorizaSeguimiento: d.autorizaSeguimiento, pendientesAsesor,
    }, `cotizacion-${q.number}`)
    // Seguimiento: aprovecha la petición para enviar los recordatorios que ya cumplieron el plazo.
    after(async () => {
      try { await processReminders() } catch (e) { console.error('No se pudieron procesar los recordatorios', e) }
    })
    await audit(null, 'COTIZACION_AUTOMATICA', 'Quotation', q.id, { numero: q.number, lineas: lineas.map((l) => ({ sku: l.sku, cantidad: l.cantidad })), total: Number(q.total), correo, campana: d.campana ?? null, ip })
    const enviado = correo === 'ENVIADO'
    return NextResponse.json({
      modo, cotizacion: q.number,
      lineas,
      // Compatibilidad con el formato de un producto.
      producto: { sku: lineas[0].sku, nombre: lineas[0].producto }, cantidad: lineas[0].cantidad, precioUnitario: lineas[0].precioUnitario,
      descuentoPct: maxPct, descuento: Number(q.discount),
      oferta: activeOffer ? { codigo: activeOffer.codigo, nombre: activeOffer.nombre, descuentoPct: activeOffer.descuentoPct, hasta: activeOffer.hasta } : null,
      subtotal: Number(q.subtotal), iva: Number(q.tax), total: Number(q.total),
      vigenteHasta: q.validUntil, recibidaEn: receivedAt, respondidaEn: new Date(),
      correo: enviado ? 'enviado' : correo === 'NO_CONFIGURADO' ? 'no_configurado' : 'error',
      pendientes,
      mensaje: `Cotización ${q.number} lista. ${enviado ? `Le enviamos el detalle a ${d.correo}.` : 'Guarde este número; un asesor le confirmará por su canal.'}${advisor ? ` Las referencias sin existencias quedaron en la solicitud ${advisor.code}; un asesor le responderá por ${d.canal}.` : ''}`,
    }, { status: 201 })
  } catch (e) {
    if (e instanceof FlowError) return badRequest(e.message, 409)
    return serverError('Error procesando solicitud pública', e)
  }
}
