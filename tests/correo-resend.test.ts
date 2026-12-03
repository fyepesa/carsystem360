import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { avisoInternoEmail, cotizacionEmail, oneClickUrl, parseRecipients, recipientsError, recordatorioEmail, respuestaAsesorEmail } from '../lib/email-templates'
import { EVENTOS, finalidadPorEvento, verifySvix } from '../lib/resend-webhook'

describe('Correo: destinatarios internos', () => {
  it('separa por coma, punto y coma o espacio, sin repetidos y en minúsculas', () => {
    expect(parseRecipients('Ventas@Taller.co, ana@x.co; ana@x.co  malo@')).toEqual(['ventas@taller.co', 'ana@x.co'])
    expect(parseRecipients('')).toEqual([])
  })
  it('valida el parámetro', () => {
    expect(recipientsError('a@b.co, c@d.com')).toBeNull()
    expect(recipientsError('a@b.co, nada')).toMatch(/inválido/)
    expect(recipientsError('  ')).toMatch(/al menos/)
  })
})

describe('Correo: plantillas', () => {
  const lineas = [{ sku: 'FR-101', producto: 'Pastillas <delanteras>', cantidad: 2, precioUnitario: 50000, descuentoPct: 5, totalLinea: 95000 }]
  it('la cotización trae detalle, totales y escapa el HTML', () => {
    const m = cotizacionEmail({
      cotizacion: 'COT-0100', para: 'cliente@x.co', cliente: 'Ana Gómez', canal: 'WhatsApp', lineas,
      subtotal: 95000, descuento: 5000, iva: 18050, total: 113050, vigenteHasta: '2026-12-18', oferta: null,
      pendientesAsesor: { solicitud: 'INT-0009', detalle: '1 × EL-402' }, enlace: 'https://app/catalogo',
    })
    expect(m.asunto).toContain('COT-0100')
    expect(m.html).toContain('Pastillas &lt;delanteras&gt;')
    expect(m.html).not.toContain('<delanteras>')
    expect(m.texto).toContain('Hola Ana:')
    expect(m.texto).toContain('INT-0009')
    expect(m.texto).toContain('2026-12-18')
    expect(m.bajaUrl).toBeUndefined()
  })
  it('el recordatorio lleva enlace de baja visible y baja de un clic', () => {
    const m = recordatorioEmail({ para: 'c@x.co', asunto: 'Su cotización', mensaje: 'Hola', enlaceBaja: 'https://app/baja?c=1&t=abc', enlace: 'https://app/catalogo', cliente: 'cus1' })
    expect(m.html).toContain('https://app/baja?c=1&amp;t=abc')
    expect(m.texto).toContain('https://app/baja?c=1&t=abc')
    expect(m.bajaUrl).toBe('https://app/api/publico/baja?c=1&t=abc')
    expect(m.cliente).toBe('cus1')
  })
  it('respuesta del asesor y aviso interno', () => {
    expect(respuestaAsesorEmail({ solicitud: 'INT-1', para: 'c@x.co', cliente: 'Ana', mensaje: 'Hola\n\nGracias', asunto: 'Resp' }).html).toContain('<p style="margin:0 0 14px">Gracias</p>')
    expect(avisoInternoEmail({ para: ['a@b.co'], asunto: 'A', mensaje: 'x', enlace: 'https://app/admin', boton: 'Ir' }).para).toEqual(['a@b.co'])
  })
  it('convierte el enlace de baja al endpoint de un clic', () => {
    expect(oneClickUrl('https://app/baja?c=1&t=2&tipo=promociones')).toBe('https://app/api/publico/baja?c=1&t=2&tipo=promociones')
  })
})

describe('Webhook de Resend (firma Svix)', () => {
  const key = Buffer.from('clave-de-prueba-del-webhook-123456')
  const secret = `whsec_${key.toString('base64')}`
  const body = JSON.stringify({ type: 'email.bounced', data: { email_id: 'abc' } })
  const ts = 1_800_000_000
  const sign = (id: string, t: number, b: string) => createHmac('sha256', key).update(`${id}.${t}.${b}`).digest('base64')

  it('acepta una firma válida, también entre varias', () => {
    const sig = sign('msg_1', ts, body)
    expect(verifySvix(secret, { id: 'msg_1', timestamp: String(ts), signature: `v1,${sig}` }, body, ts)).toBe(true)
    expect(verifySvix(secret, { id: 'msg_1', timestamp: String(ts), signature: `v1,otra v1,${sig}` }, body, ts + 10)).toBe(true)
  })
  it('rechaza cuerpo alterado, clave equivocada, marca de tiempo vieja o cabeceras faltantes', () => {
    const sig = sign('msg_1', ts, body)
    expect(verifySvix(secret, { id: 'msg_1', timestamp: String(ts), signature: `v1,${sig}` }, body + ' ', ts)).toBe(false)
    expect(verifySvix(`whsec_${Buffer.from('otra').toString('base64')}`, { id: 'msg_1', timestamp: String(ts), signature: `v1,${sig}` }, body, ts)).toBe(false)
    expect(verifySvix(secret, { id: 'msg_1', timestamp: String(ts), signature: `v1,${sig}` }, body, ts + 301)).toBe(false)
    expect(verifySvix(secret, { id: null, timestamp: String(ts), signature: `v1,${sig}` }, body, ts)).toBe(false)
    expect(verifySvix('', { id: 'msg_1', timestamp: String(ts), signature: `v1,${sig}` }, body, ts)).toBe(false)
  })
  it('traduce eventos y la finalidad a retirar por queja', () => {
    expect(EVENTOS['email.bounced']).toBe('email.rebotado')
    expect(EVENTOS['email.opened']).toBeUndefined()
    expect(finalidadPorEvento('email.promocion')).toBe('promociones')
    expect(finalidadPorEvento('recordatorio.cotizacion')).toBe('seguimiento')
    expect(finalidadPorEvento('cotizacion.automatica')).toBeNull()
  })
})
