import { describe, expect, it } from 'vitest'
import {
  agruparErrores, correoAlertaErrores, estadoRespaldo, firmaError, inicioRevision, sanitizarMensaje, RESPALDO_VENCIDO_HORAS,
} from '../lib/monitoreo-rules'

describe('Monitoreo: limpieza de mensajes (Ley 1581 y secretos)', () => {
  it('oculta cadenas de conexión con usuario y clave', () => {
    const m = sanitizarMensaje(new Error("Can't reach database server at postgresql://postgres.abc:Sup3rClave@aws-0-sa-east-1.pooler.supabase.com:5432/postgres"))
    expect(m).toContain('[conexión]')
    expect(m).not.toContain('Sup3rClave')
  })
  it('oculta correos, teléfonos, documentos, tokens y claves de API', () => {
    const m = sanitizarMensaje('Cliente ana.perez@correo.com tel 300 123 4567 cc 1.020.304.050 Bearer abc.def.ghi re_123456789abcdef')
    expect(m).not.toMatch(/ana\.perez|300 123 4567|1\.020\.304\.050|abc\.def\.ghi|re_123456789abcdef/)
    expect(m).toContain('[correo]')
    expect(m).toContain('Bearer [oculto]')
    expect(m).toContain('[clave]')
  })
  it('deja una sola línea de máximo 300 caracteres', () => {
    const m = sanitizarMensaje(`linea1\nlinea2 ${'x'.repeat(500)}`)
    expect(m.includes('\n')).toBe(false)
    expect(m.length).toBe(300)
  })
  it('incluye el tipo del error', () => {
    expect(sanitizarMensaje(new TypeError('x is undefined'))).toBe('TypeError: x is undefined')
  })
})

describe('Monitoreo: agrupación', () => {
  it('la firma ignora números e ids variables', () => {
    expect(firmaError('API', 'Pedido cmabc1234567890abcdefghij no existe (fila 12)')).toBe(firmaError('API', 'Pedido cmzzz9999999999zzzzzzzzzz no existe (fila 99)'))
    expect(firmaError('API', 'a')).not.toBe(firmaError('Otra', 'a'))
  })
  it('agrupa por firma, cuenta, junta rutas y ordena por frecuencia', () => {
    const t = (h: number) => new Date(Date.UTC(2026, 11, 11, h))
    const g = agruparErrores([
      { firma: 'a', origen: 'API pedidos', mensaje: 'viejo', ruta: '/api/pedidos', fecha: t(1) },
      { firma: 'b', origen: 'API bi', mensaje: 'b', ruta: '/api/bi', fecha: t(2) },
      { firma: 'a', origen: 'API pedidos', mensaje: 'nuevo', ruta: '/api/pedidos/1', fecha: t(3) },
    ])
    expect(g.map((x) => x.firma)).toEqual(['a', 'b'])
    expect(g[0]).toMatchObject({ veces: 2, mensaje: 'nuevo', rutas: ['/api/pedidos', '/api/pedidos/1'], primera: t(1), ultima: t(3) })
  })
})

describe('Monitoreo: ventana de revisión y correo', () => {
  const ahora = new Date('2026-12-11T15:00:00Z')
  it('revisa desde el último aviso, pero nunca más de 24 h atrás', () => {
    expect(inicioRevision(null, ahora).toISOString()).toBe('2026-12-10T15:00:00.000Z')
    expect(inicioRevision(new Date('2026-12-11T14:00:00Z'), ahora).toISOString()).toBe('2026-12-11T14:00:00.000Z')
    expect(inicioRevision(new Date('2026-12-01T00:00:00Z'), ahora).toISOString()).toBe('2026-12-10T15:00:00.000Z')
  })
  it('el correo escapa HTML y resume los grupos', () => {
    const c = correoAlertaErrores([{ firma: 'a', origen: '<script>', mensaje: 'falla & más', rutas: ['/api/x'], veces: 3, primera: ahora, ultima: ahora }], 3, 'https://app/admin')
    expect(c.asunto).toBe('CarSystem360: 3 errores en el servidor')
    expect(c.html).toContain('&lt;script&gt;')
    expect(c.html).not.toContain('<script>')
    expect(c.texto).toContain('3× <script>: falla & más (/api/x)')
  })
})

describe('Monitoreo: estado del respaldo', () => {
  const ahora = new Date('2026-12-11T15:00:00Z')
  it('sin reportes, al día, vencido y fallido', () => {
    expect(estadoRespaldo(null, ahora)).toBe('SIN_DATOS')
    expect(estadoRespaldo({ estado: 'OK', fecha: new Date(ahora.getTime() - 3_600_000) }, ahora)).toBe('AL_DIA')
    expect(estadoRespaldo({ estado: 'OK', fecha: new Date(ahora.getTime() - (RESPALDO_VENCIDO_HORAS + 1) * 3_600_000) }, ahora)).toBe('VENCIDO')
    expect(estadoRespaldo({ estado: 'FALLIDO', fecha: ahora }, ahora)).toBe('FALLIDO')
  })
})
