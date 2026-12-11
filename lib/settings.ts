// Parámetros del sistema (tabla SystemSetting): lectura con valor por defecto y validación por clave.
import { prisma } from '@/lib/db'
import { recipientsError } from '@/lib/email-templates'

type Rule = { label: string; check: (v: string) => string | null }

const intRange = (min: number, max: number, unit: string) => (v: string) =>
  /^\d+$/.test(v) && Number(v) >= min && Number(v) <= max ? null : `Debe ser un número entero entre ${min} y ${max} ${unit}.`

/** Reglas para las claves conocidas; las claves nuevas solo exigen texto no vacío. */
export const SETTING_RULES: Record<string, Rule> = {
  'impuestos.iva': { label: 'Tarifa de IVA (%)', check: intRange(0, 100, '(%)') },
  'cotizaciones.vigencia_dias': { label: 'Vigencia de cotizaciones', check: intRange(1, 365, 'días') },
  'precios.margen_minimo_pct': { label: 'Margen mínimo sobre el precio neto (%)', check: intRange(0, 90, '(%)') },
  'marketing.roas_umbral': { label: 'Umbral de ROAS para alerta (veces)', check: (v) => (/^\d+([.,]\d{1,2})?$/.test(v) && Number(v.replace(',', '.')) > 0 && Number(v.replace(',', '.')) <= 50 ? null : 'Debe ser un número mayor que 0 y hasta 50, p. ej. 1,5.') },
  'precios.descuento_segmento.TALLER': { label: 'Descuento automático para talleres (%)', check: intRange(0, 30, '(%)') },
  'precios.descuento_segmento.PARTICULAR': { label: 'Descuento automático para particulares (%)', check: intRange(0, 30, '(%)') },
  'seguimiento.plazo_min': { label: 'Plazo entre recordatorios (minutos)', check: intRange(1, 10080, 'minutos') },
  'seguimiento.plantilla_A': { label: 'Recordatorio versión A', check: (v) => (v.trim().length >= 20 && v.length <= 500 ? null : 'Entre 20 y 500 caracteres.') },
  'seguimiento.plantilla_B': { label: 'Recordatorio versión B', check: (v) => (v.trim().length >= 20 && v.length <= 500 ? null : 'Entre 20 y 500 caracteres.') },
  'email.limite_diario': { label: 'Límite diario de correos de e-mail marketing', check: intRange(1, 2000, 'correos') },
  'email.reserva_transaccional': { label: 'Correos diarios reservados para cotizaciones y respuestas (Resend)', check: intRange(0, 500, 'correos') },
  'correo.asesores': { label: 'Correos de los asesores (avisos de solicitudes sin existencias)', check: recipientsError },
  'correo.marketing': { label: 'Correos del equipo de marketing (alertas de ROAS)', check: recipientsError },
  'correo.alertas': { label: 'Correos que reciben las alertas de errores y respaldos', check: recipientsError },
  'privacidad.correo': { label: 'Correo para solicitudes de datos personales (política de tratamiento)', check: (v) => (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(v.trim()) && v.length <= 120 ? null : 'Escriba un correo válido.') },
  moneda: { label: 'Moneda', check: (v) => (/^[A-Z]{3}$/.test(v) ? null : 'Use el código ISO de 3 letras, p. ej. COP.') },
}

export function validateSetting(key: string, value: string): string | null {
  return SETTING_RULES?.[key]?.check(value) ?? null
}

export async function getSetting(key: string, fallback: string): Promise<string> {
  try {
    const s = await prisma.systemSetting.findUnique({ where: { key }, select: { value: true } })
    return s?.value ?? fallback
  } catch {
    return fallback
  }
}

/** Días de vigencia por defecto de una cotización (parámetro cotizaciones.vigencia_dias). */
export async function quoteValidityDays(): Promise<number> {
  const n = Number(await getSetting('cotizaciones.vigencia_dias', '15'))
  return Number.isInteger(n) && n > 0 ? n : 15
}

/** Margen mínimo (%) que ningún descuento ni regla de precio puede romper (parámetro precios.margen_minimo_pct). */
export async function minMarginPct(): Promise<number> {
  const n = Number(await getSetting('precios.margen_minimo_pct', '20'))
  return Number.isFinite(n) && n >= 0 && n < 100 ? n : 20
}
