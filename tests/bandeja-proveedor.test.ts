import { afterEach, describe, expect, it, vi } from 'vitest'

// La base de datos no se usa en triageCase; se simula para no requerir conexión.
vi.mock('@/lib/db', () => ({ prisma: {} }))

import { triageCase } from '@/lib/ai-inbox'
import type { CaseFile } from '@/lib/ai-inbox-rules'

const c: CaseFile = {
  codigo: 'I0300', canal: 'WhatsApp', tipoCliente: 'TALLER', sku: 'FR-101', producto: 'Pastillas de freno',
  cantidad: 2, disponible: 0, vehiculo: 'Mazda 3 2019', mensaje: 'Las necesito para un cliente, escríbame a juan@taller.com', horasEsperando: 0.5,
}

function geminiReply(obj: unknown) {
  return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] }, finishReason: 'STOP' }] }), { status: 200 })
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('Proveedor Gemini (simulado)', () => {
  it('9. Usa Gemini, envía solo el expediente (sin correo del cliente) y acepta un borrador válido', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key')
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    const fetchMock = vi.fn().mockResolvedValue(geminiReply({
      urgencia: 'MEDIA', justificacion: 'Taller con pedido pequeño.',
      borrador: 'Buen día. Gracias por escribirnos. Recibimos su solicitud de dos juegos de pastillas para Mazda 3 2019. En este momento no hay existencias suficientes; un asesor le confirmará disponibilidad y precio por este medio.',
    }))
    vi.stubGlobal('fetch', fetchMock)
    const r = await triageCase(c)
    expect(r.proveedor).toBe('gemini')
    expect(r.urgencia).toBe('MEDIA')
    expect(r.alertas).toEqual([])
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toContain('generativelanguage.googleapis.com')
    expect(init.headers['x-goog-api-key']).toBe('test-key')
    expect(init.body).not.toContain('juan@taller.com')
  })

  it('10. Si Gemini devuelve un precio, el borrador se reemplaza por la plantilla segura', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key')
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(geminiReply({ urgencia: 'BAJA', justificacion: 'x', borrador: 'Le dejamos las pastillas en $95.000 cada una, con envío gratis. Saludos cordiales.' })))
    const r = await triageCase(c)
    expect(r.borrador).not.toContain('95.000')
    expect(r.alertas.join(' ')).toMatch(/descartado/)
  })

  it('11. Si Gemini falla y no hay Claude, responde con reglas sin lanzar error', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key')
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 429 })))
    const r = await triageCase(c)
    expect(r.proveedor).toBe('reglas')
    expect(r.errores[0]).toContain('429')
  })

  it('12. Ante «alta demanda» (503) reintenta y responde con Gemini', async () => {
    vi.stubEnv('GEMINI_API_KEY', 'test-key')
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    const busy = () => new Response(JSON.stringify({ error: { status: 'UNAVAILABLE', message: 'high demand' } }), { status: 503 })
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(busy())
      .mockResolvedValueOnce(geminiReply({ urgencia: 'MEDIA', justificacion: 'Taller.', borrador: 'Buen día. Gracias por escribirnos. Recibimos su solicitud de pastillas para Mazda 3 2019; en este momento no hay existencias suficientes y un asesor le confirmará disponibilidad y precio por este medio.' }))
    vi.stubGlobal('fetch', fetchMock)
    const r = await triageCase(c)
    expect(r.proveedor).toBe('gemini')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
