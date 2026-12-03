import { describe, expect, it } from 'vitest'
import {
  consentOf, cupoDisponible, greetingName, describeSegment, envioRates, matchesSegment, promoStatus, renderPromoEmail, unknownVars, validEmail, withConsent,
} from '../lib/email-marketing-rules'

const cliente = (over: Partial<Parameters<typeof promoStatus>[0]> = {}) => ({
  active: true, email: 'taller@ejemplo.co', dataConsent: 'Sí', commPreferences: 'Promociones por correo: autorizado (formulario web 2026-12-03)', ...over,
})

describe('E-mail marketing: autorizaciones por finalidad', () => {
  it('lee el formato antiguo de una sola cláusula', () => {
    expect(consentOf('Seguimiento comercial: autorizado', 'seguimiento')).toBe('autorizado')
    expect(consentOf('Seguimiento comercial: retirado (baja 2026-12-02)', 'seguimiento')).toBe('retirado')
    expect(consentOf('Seguimiento comercial: no autorizado', 'seguimiento')).toBe('no autorizado')
    expect(consentOf('Seguimiento comercial: autorizado', 'promociones')).toBeNull()
    expect(consentOf(null, 'promociones')).toBeNull()
  })
  it('la baja de promociones no toca la autorización de recordatorios', () => {
    const p = withConsent('Seguimiento comercial: autorizado', 'promociones', 'autorizado', 'formulario web')
    expect(p).toBe('Seguimiento comercial: autorizado; Promociones por correo: autorizado (formulario web)')
    const baja = withConsent(p, 'promociones', 'retirado', 'baja 2026-12-04')
    expect(consentOf(baja, 'seguimiento')).toBe('autorizado')
    expect(consentOf(baja, 'promociones')).toBe('retirado')
    // La búsqueda de recordatorios usa «contains: 'Seguimiento comercial: autorizado'»: debe seguir funcionando.
    expect(baja).toContain('Seguimiento comercial: autorizado')
  })
  it('reemplaza la cláusula sin duplicarla y limpia separadores de la nota', () => {
    const p = withConsent(withConsent(null, 'promociones', 'autorizado', 'a; b'), 'promociones', 'autorizado', 'c')
    expect(p).toBe('Promociones por correo: autorizado (c)')
    expect(withConsent(null, 'promociones', 'autorizado', 'x; y')).toBe('Promociones por correo: autorizado (x y)')
  })
})

describe('E-mail marketing: quién recibe promociones', () => {
  it('solo con autorización expresa de promociones', () => {
    expect(promoStatus(cliente())).toBe('apto')
    expect(promoStatus(cliente({ commPreferences: 'Seguimiento comercial: autorizado' }))).toBe('sin_autorizacion')
    expect(promoStatus(cliente({ commPreferences: null }))).toBe('sin_autorizacion')
    expect(promoStatus(cliente({ dataConsent: 'No' }))).toBe('sin_autorizacion')
  })
  it('respeta la baja, el correo y el estado del cliente', () => {
    expect(promoStatus(cliente({ commPreferences: 'Promociones por correo: retirado (baja 2026-12-04)' }))).toBe('dado_de_baja')
    expect(promoStatus(cliente({ email: null }))).toBe('sin_correo')
    expect(promoStatus(cliente({ email: '  ' }))).toBe('sin_correo')
    expect(promoStatus(cliente({ email: 'sin-arroba.co' }))).toBe('correo_invalido')
    expect(promoStatus(cliente({ active: false }))).toBe('inactivo')
    expect(validEmail('ana@correo.com.co')).toBe(true)
  })
})

describe('E-mail marketing: saludo', () => {
  it('usa el nombre de pila o el del taller', () => {
    expect(greetingName('PARTICULAR', 'Laura Gómez', null)).toBe('Laura')
    expect(greetingName('TALLER', 'Mecánica Rápida Norte', null)).toBe('Mecánica Rápida Norte')
    expect(greetingName('TALLER', 'Taller La 80', 'Jorge Ríos')).toBe('Jorge')
  })
})

describe('E-mail marketing: segmentos', () => {
  const c = { type: 'TALLER', city: 'Medellín', rfm: 'Leales' }
  it('filtra por tipo, RFM y ciudad (sin distinguir mayúsculas)', () => {
    expect(matchesSegment(c, { tipo: 'TODOS', rfm: 'TODOS' })).toBe(true)
    expect(matchesSegment(c, { tipo: 'PARTICULAR' })).toBe(false)
    expect(matchesSegment(c, { rfm: 'Dormidos' })).toBe(false)
    expect(matchesSegment(c, { ciudad: 'medellín ' })).toBe(true)
    expect(matchesSegment({ ...c, rfm: null }, { rfm: 'Sin compras' })).toBe(true)
    expect(describeSegment({ tipo: 'TALLER', rfm: 'Leales', ciudad: 'Bello' })).toBe('Talleres · RFM: Leales · Ciudad: Bello')
  })
})

describe('E-mail marketing: correo y métricas', () => {
  it('el correo trae remitente, motivo y enlace de baja, y escapa el HTML', () => {
    const m = renderPromoEmail({ asunto: 'Oferta', mensaje: 'Hola <b>Ana</b>\n\nSegundo párrafo', enlace: 'https://x.co/c', enlaceBaja: 'https://x.co/baja?c=1&t=2' })
    expect(m.html).toContain('&lt;b&gt;Ana&lt;/b&gt;')
    expect(m.html).toContain('https://x.co/baja?c=1&amp;t=2')
    expect(m.html).toContain('Ley 1581')
    expect(m.texto).toContain('https://x.co/baja?c=1&t=2')
  })
  it('detecta variables mal escritas', () => {
    expect(unknownVars('Hola {nombre}, {descuento} hasta {hasta}')).toEqual([])
    expect(unknownVars('Hola {Nombre} {precio}')).toEqual(['Nombre', 'precio'])
  })
  it('calcula tasas y cupo diario', () => {
    const r = envioRates({ destinatarios: 50, entregados: 40, errores: 10, clicsUnicos: 8, solicitudes: 2, ventas: 1, valorVentas: 100000, bajas: 1 })
    expect(r).toEqual({ entrega: 80, ctr: 20, conversion: 5, bajas: 2.5 })
    expect(envioRates({ destinatarios: 0, entregados: 0, errores: 0, clicsUnicos: 0, solicitudes: 0, ventas: 0, valorVentas: 0, bajas: 0 }).ctr).toBeNull()
    expect(cupoDisponible(100, 120)).toBe(0)
    expect(cupoDisponible(100, 30)).toBe(70)
  })
})
