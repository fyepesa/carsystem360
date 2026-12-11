// Parámetros de contabilidad y facturación (tabla SystemSetting, valores JSON).
import { z } from 'zod'
import { prisma } from '@/lib/db'

export const EMPRESA_KEY = 'contabilidad.empresa'
export const CONFIG_KEY = 'contabilidad.config'

/** Datos del emisor que exige la factura electrónica (los del RUT de la empresa). */
export const empresaSchema = z.object({
  razonSocial: z.string().trim().min(2, 'Razón social obligatoria.').max(200),
  nit: z.string().trim().regex(/^\d{5,15}$/, 'NIT sin puntos ni dígito de verificación.'),
  dv: z.string().trim().regex(/^\d$/, 'Dígito de verificación de un número.'),
  personType: z.enum(['NATURAL', 'JURIDICA']).default('JURIDICA'),
  vatRegime: z.enum(['RESPONSABLE_IVA', 'NO_RESPONSABLE_IVA']).default('RESPONSABLE_IVA'),
  responsabilidades: z.string().trim().max(120).default('R-99-PN'),
  direccion: z.string().trim().max(200).default(''),
  municipio: z.string().trim().max(80).default(''),
  codigoMunicipio: z.string().trim().regex(/^(\d{5})?$/, 'Código DIVIPOLA de 5 dígitos.').default(''),
  email: z.string().trim().max(120).default(''),
  telefono: z.string().trim().max(40).default(''),
  esAgenteRetencion: z.boolean().default(false),
  esGranContribuyente: z.boolean().default(false),
  esAutorretenedor: z.boolean().default(false),
  esAgenteReteIca: z.boolean().default(false),
})
export type Empresa = z.infer<typeof empresaSchema>

export const EMPRESA_DEFAULT: Empresa = {
  razonSocial: 'CarSystem 360 S.A.S. (configurar)', nit: '900000000', dv: '0', personType: 'JURIDICA', vatRegime: 'RESPONSABLE_IVA',
  responsabilidades: 'R-99-PN', direccion: '', municipio: '', codigoMunicipio: '', email: '', telefono: '',
  esAgenteRetencion: false, esGranContribuyente: false, esAutorretenedor: false, esAgenteReteIca: false,
}

/** Cuentas que usan los asientos automáticos. Si el contador crea auxiliares, aquí se apunta al auxiliar. */
export const CUENTAS_DEFAULT = {
  caja: '110505',
  bancos: '111005',
  clientes: '130505',
  anticiposClientes: '280505',
  retefuenteSufrida: '135515',
  reteivaSufrida: '135517',
  reteicaSufrida: '135518',
  ingresosVentas: '4135',
  devolucionesVentas: '4175',
  ivaGenerado: '2408',
  ivaDescontable: '2408',
  inventario: '1435',
  costoVentas: '6135',
  sobrantesInventario: '4295',
  faltantesInventario: '5195',
  proveedores: '220505',
  costosGastosPorPagar: '2335',
  gastoServicios: '5135',
  gastoHonorarios: '5110',
  gastoArrendamientos: '5120',
  gastoDiversos: '5195',
  gananciasPerdidas: '5905',
  utilidadEjercicio: '3605',
  perdidaEjercicio: '3610',
} as const
export type CuentaClave = keyof typeof CUENTAS_DEFAULT

export const configSchema = z.object({
  /** Desde esta fecha (AAAA-MM-DD) se contabilizan pagos y documentos automáticamente. */
  fechaInicio: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Valor de la UVT del año (Resolución DIAN 000238 de 2025: $52.374 para 2026). */
  uvt: z.number().positive(),
  diasCreditoProveedor: z.number().int().min(0).max(365).default(30),
  cuentas: z.record(z.string(), z.string()).default({}),
})
export type ConfigContable = z.infer<typeof configSchema> & { cuentas: Record<CuentaClave, string> }

export function defaultConfig(now = new Date()): z.infer<typeof configSchema> {
  const y = now.getUTCFullYear()
  const m = String(now.getUTCMonth() + 1).padStart(2, '0')
  return { fechaInicio: `${y}-${m}-01`, uvt: 52374, diasCreditoProveedor: 30, cuentas: {} }
}

async function readJson(key: string): Promise<unknown> {
  try {
    const s = await prisma.systemSetting.findUnique({ where: { key }, select: { value: true } })
    return s ? JSON.parse(s.value) : null
  } catch {
    return null
  }
}

export async function getEmpresa(): Promise<{ data: Empresa; configured: boolean }> {
  const raw = await readJson(EMPRESA_KEY)
  const p = empresaSchema.safeParse(raw)
  return p.success ? { data: p.data, configured: true } : { data: EMPRESA_DEFAULT, configured: false }
}

export async function getConfig(): Promise<ConfigContable> {
  const raw = await readJson(CONFIG_KEY)
  const p = configSchema.safeParse(raw)
  const base = p.success ? p.data : defaultConfig()
  return { ...base, cuentas: { ...CUENTAS_DEFAULT, ...base.cuentas } as Record<CuentaClave, string> }
}

export async function saveJson(key: string, value: unknown, description: string) {
  const v = JSON.stringify(value)
  await prisma.systemSetting.upsert({ where: { key }, update: { value: v }, create: { key, value: v, description } })
}

export const CUENTA_LABELS: Record<CuentaClave, string> = {
  caja: 'Caja (pagos en efectivo)',
  bancos: 'Bancos (transferencias, tarjetas, billeteras)',
  clientes: 'Clientes (cuentas por cobrar)',
  anticiposClientes: 'Anticipos de clientes (pagos antes de facturar)',
  retefuenteSufrida: 'Retención en la fuente que nos practican',
  reteivaSufrida: 'ReteIVA que nos practican',
  reteicaSufrida: 'ReteICA que nos practican',
  ingresosVentas: 'Ingresos por ventas',
  devolucionesVentas: 'Devoluciones en ventas',
  ivaGenerado: 'IVA generado (ventas)',
  ivaDescontable: 'IVA descontable (compras)',
  inventario: 'Inventario de mercancías',
  costoVentas: 'Costo de ventas',
  sobrantesInventario: 'Sobrantes de inventario (ajuste positivo por conteo)',
  faltantesInventario: 'Faltantes de inventario (ajuste negativo por conteo)',
  proveedores: 'Proveedores',
  costosGastosPorPagar: 'Costos y gastos por pagar',
  gastoServicios: 'Gasto por servicios',
  gastoHonorarios: 'Gasto por honorarios',
  gastoArrendamientos: 'Gasto por arrendamientos',
  gastoDiversos: 'Gastos diversos',
  gananciasPerdidas: 'Ganancias y pérdidas (cierre)',
  utilidadEjercicio: 'Utilidad del ejercicio',
  perdidaEjercicio: 'Pérdida del ejercicio',
}

export const ALEGRA_KEY = 'integraciones.alegra'

/** Mapeo PUC → id de cuenta en Alegra y plantilla de numeración de los comprobantes. */
export async function alegraOptions(): Promise<{ accountMap: Record<string, number>; numberTemplateId?: number }> {
  const raw = (await readJson(ALEGRA_KEY)) as { accountMap?: Record<string, number>; numberTemplateId?: number } | null
  return { accountMap: raw?.accountMap ?? {}, numberTemplateId: raw?.numberTemplateId }
}
