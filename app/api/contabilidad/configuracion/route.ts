import { NextResponse } from 'next/server'
import { z } from 'zod'
import { apiGuard, audit } from '@/lib/authz'
import { badRequest, readJson, serverError } from '@/lib/api'
import { CONFIG_KEY, CUENTAS_DEFAULT, EMPRESA_KEY, configSchema, empresaSchema, getConfig, saveJson, type CuentaClave } from '@/lib/contabilidad/config'
import { nitDv } from '@/lib/contabilidad/reglas'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

const bool = z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]).default(false)
const empresaInput = empresaSchema.extend({ esAgenteRetencion: bool, esGranContribuyente: bool, esAutorretenedor: bool, esAgenteReteIca: bool })
const generalInput = z.object({
  fechaInicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida.'),
  uvt: z.coerce.number().positive('UVT inválida.').max(1_000_000),
  diasCreditoProveedor: z.coerce.number().int().min(0).max(365),
})
const cuentasInput = z.record(z.string(), z.string().trim().regex(/^\d{4,10}$/, 'Código de cuenta inválido.'))

function firstIssue(e: z.ZodError) {
  return e.issues[0]?.message ?? 'Datos inválidos.'
}

/**
 * Guarda una sección de la parametrización (accounting.manage). Cuerpo plano con «section»:
 * empresa (datos del emisor), general (fecha de inicio, UVT, plazo a proveedores) o cuentas (mapeo de los asientos).
 */
export async function PATCH(req: Request) {
  const g = await apiGuard('accounting.manage')
  if (!g.ok) return g.response
  const raw = (await readJson(req)) as Record<string, unknown> | null
  if (!raw || typeof raw !== 'object') return badRequest('Solicitud inválida.')
  const { section, ...rest } = raw
  try {
    if (section === 'empresa') {
      const p = empresaInput.safeParse(rest)
      if (!p.success) return badRequest(firstIssue(p.error))
      const dv = nitDv(p.data.nit)
      if (dv !== p.data.dv) return badRequest(`El dígito de verificación del NIT ${p.data.nit} es ${dv}.`)
      await saveJson(EMPRESA_KEY, p.data, 'Datos del emisor de la factura electrónica')
    } else if (section === 'general') {
      const p = generalInput.safeParse(rest)
      if (!p.success) return badRequest(firstIssue(p.error))
      const cur = await getConfig()
      await saveJson(CONFIG_KEY, configSchema.parse({ ...p.data, cuentas: overrides(cur.cuentas) }), 'Parámetros de contabilidad')
    } else if (section === 'cuentas') {
      const p = cuentasInput.safeParse(rest)
      if (!p.success) return badRequest(firstIssue(p.error))
      const keys = Object.keys(p.data).filter((k): k is CuentaClave => k in CUENTAS_DEFAULT)
      const codes = [...new Set(keys.map((k) => p.data[k]))]
      const found = await prisma.ledgerAccount.findMany({ where: { code: { in: codes } }, select: { code: true } })
      const missing = codes.filter((c) => !found.some((a) => a.code === c))
      if (missing.length) return badRequest(`No existen en el plan de cuentas: ${missing.join(', ')}.`)
      const parents = await prisma.ledgerAccount.findMany({ where: { parentCode: { in: codes } }, select: { parentCode: true }, distinct: ['parentCode'] })
      if (parents.length) return badRequest(`Estas cuentas tienen subcuentas y no reciben movimiento: ${parents.map((x) => x.parentCode).join(', ')}.`)
      const cur = await getConfig()
      const next = { ...cur.cuentas, ...Object.fromEntries(keys.map((k) => [k, p.data[k]])) }
      await saveJson(CONFIG_KEY, { fechaInicio: cur.fechaInicio, uvt: cur.uvt, diasCreditoProveedor: cur.diasCreditoProveedor, cuentas: overrides(next) }, 'Parámetros de contabilidad')
    } else {
      return badRequest('Sección inválida.')
    }
    await audit(g.user, 'CONFIGURAR_CONTABILIDAD', 'SystemSetting', section === 'empresa' ? EMPRESA_KEY : CONFIG_KEY, { seccion: section })
    return NextResponse.json({ message: 'Parámetros guardados.' })
  } catch (e) {
    return serverError('Error guardando parámetros contables', e)
  }
}

function overrides(c: Record<string, string>) {
  return Object.fromEntries(Object.entries(c).filter(([k, v]) => CUENTAS_DEFAULT[k as CuentaClave] !== v))
}
