import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const created: { data: Record<string, unknown> }[] = []
vi.mock('@/lib/db', () => ({
  prisma: {
    integrationEvent: { create: async (a: { data: Record<string, unknown> }) => { created.push(a); return a.data } },
    systemSetting: { findUnique: async () => null },
  },
}))

const { deliverEmail, emailProvider, explainResendError, usingTestSender } = await import('../lib/email')

const msg = { para: 'cliente@x.co', asunto: 'Hola', html: '<p>Hola</p>', texto: 'Hola', bajaUrl: 'https://app/api/publico/baja?c=1&t=2', cliente: 'cus1' }
const env = { ...process.env }

beforeEach(() => { created.length = 0 })
afterEach(() => { process.env = { ...env }; vi.unstubAllGlobals() })

describe('Capa de envío: Resend con respaldo en Make', () => {
  it('sin RESEND_API_KEY usa Make y conserva el payload de siempre', async () => {
    delete process.env.RESEND_API_KEY
    process.env.MAKE_WEBHOOK_URL = 'https://hook.make.test/x'
    const calls: { url: string; body: Record<string, unknown> }[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { calls.push({ url, body: JSON.parse(String(init.body)) }); return new Response('ok') })
    expect(emailProvider()).toBe('make')
    expect(await deliverEmail('cotizacion.automatica', 'COT-1', msg, { cotizacion: 'COT-1', detalleHtml: '<table>' })).toBe('ENVIADO')
    expect(calls[0].url).toBe('https://hook.make.test/x')
    expect(calls[0].body).toMatchObject({ evento: 'cotizacion.automatica', referencia: 'COT-1', detalleHtml: '<table>' })
    expect(created[0].data).toMatchObject({ provider: 'make', status: 'ENVIADO' })
  })

  it('con RESEND_API_KEY envía a Resend con baja de un clic, clave de idempotencia y registra el id', async () => {
    process.env.RESEND_API_KEY = 're_test'
    process.env.EMAIL_REPLY_TO = 'ventas@taller.co'
    const calls: { url: string; init: RequestInit }[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { calls.push({ url, init }); return Response.json({ id: 'em_123' }) })
    expect(usingTestSender()).toBe(true)
    expect(await deliverEmail('recordatorio.cotizacion', 'COT-2', msg, {}, 'recordatorio-COT-2-1')).toBe('ENVIADO')
    expect(calls[0].url).toBe('https://api.resend.com/emails')
    const h = calls[0].init.headers as Record<string, string>
    expect(h.Authorization).toBe('Bearer re_test')
    expect(h['Idempotency-Key']).toBe('recordatorio-COT-2-1')
    const body = JSON.parse(String(calls[0].init.body))
    expect(body).toMatchObject({ from: 'Carsystem 360 <onboarding@resend.dev>', to: ['cliente@x.co'], subject: 'Hola', reply_to: 'ventas@taller.co' })
    expect(body.headers['List-Unsubscribe']).toBe('<https://app/api/publico/baja?c=1&t=2>')
    expect(body.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    expect(created[0].data).toMatchObject({ provider: 'resend', status: 'ENVIADO', reference: 'COT-2', payload: { id: 'em_123', detalle: null, cliente: 'cus1' } })
  })

  it('EMAIL_PROVIDER=make fuerza el respaldo aunque exista la clave', () => {
    process.env.RESEND_API_KEY = 're_test'
    process.env.EMAIL_PROVIDER = 'make'
    expect(emailProvider()).toBe('make')
  })

  it('registra el error de Resend y reintenta una vez si pide bajar el ritmo', async () => {
    process.env.RESEND_API_KEY = 're_test'
    process.env.EMAIL_FROM = 'Carsystem 360 <ventas@carsystem.co>'
    let n = 0
    vi.stubGlobal('fetch', async () => {
      n++
      return n === 1
        ? Response.json({ name: 'rate_limit_exceeded', message: 'Too many requests' }, { status: 429 })
        : Response.json({ name: 'validation_error', message: 'The carsystem.co domain is not verified.' }, { status: 403 })
    })
    expect(usingTestSender()).toBe(false)
    expect(await deliverEmail('email.promocion', 'CMP-9', msg, {})).toBe('ERROR')
    expect(n).toBe(2)
    expect((created[0].data.payload as { detalle: string }).detalle).toContain('domain is not verified')
  })

  it('sin destinatario no llama a Resend', async () => {
    process.env.RESEND_API_KEY = 're_test'
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    expect(await deliverEmail('marketing.roas_bajo', 'CMP-1', null, {})).toBe('NO_CONFIGURADO')
    expect(f).not.toHaveBeenCalled()
  })
})

describe('Mensajes de error de Resend', () => {
  it('explica el dominio sin verificar, el remitente de prueba y el cupo', () => {
    expect(explainResendError('HTTP 403 validation_error: The midominio.com domain is not verified. Please, add and verify your domain')).toContain('midominio.com no está verificado')
    expect(explainResendError('HTTP 403 validation_error: You can only send testing emails to your own email address')).toContain('remitente de prueba')
    expect(explainResendError('HTTP 429 daily_quota_exceeded')).toContain('cupo')
    expect(explainResendError('HTTP 500 application_error')).toBe('Resend no aceptó el correo: HTTP 500 application_error.')
  })
})
