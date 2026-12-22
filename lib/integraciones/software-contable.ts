// Conectores con software contable externo (Siigo, Alegra) para cuando la empresa quiera llevar la contabilidad
// oficial allá. CarSystem360 sigue siendo la fuente de los documentos; el conector envía cada comprobante.
//
// Siigo API (https://api.siigo.com): POST /auth {username, access_key} → access_token; cabecera Partner-Id;
//   comprobantes en /v1/journals con document.id, date, items[{account{code, movement}, customer{identification,
//   branch_office}, description, value}], observations. Siigo usa los mismos códigos PUC.
// Alegra API (https://api.alegra.com/api/v1, autenticación Basic correo:token): POST /journals con date,
//   observations, numberTemplate y entries[{id, debit|credit, description}]. «id» es el id interno de la cuenta en
//   Alegra: se configura un mapeo PUC → id en Contabilidad › Integraciones.
// Sin credenciales el conector trabaja en «modo preparado»: arma la carga y la deja en IntegrationEvent para revisarla.
// Las credenciales solo se leen de variables de entorno y son de la empresa principal (integrationEnv()).
import type { IntegrationEnv } from '@/lib/plataforma/tenancy'

export interface JournalForExport {
  type: string
  number: number
  date: Date
  description: string
  documentRef?: string | null
  lines: { accountCode: string; debit: number; credit: number; description?: string | null; thirdPartyDocument?: string | null }[]
}

export interface PushResult {
  ok: boolean
  mode: 'preparado' | 'enviado'
  ref?: string
  message: string
  payload: unknown
}

export interface AccountingConnector {
  id: 'siigo' | 'alegra'
  label: string
  configured: boolean
  buildPayload(e: JournalForExport, opts?: Record<string, unknown>): { payload?: unknown; error?: string }
  push(e: JournalForExport, opts?: Record<string, unknown>): Promise<PushResult>
}

const ymd = (d: Date) => d.toISOString().slice(0, 10)

export function siigoPayload(e: JournalForExport, documentId: number) {
  return {
    document: { id: documentId },
    date: ymd(e.date),
    items: e.lines.map((l) => ({
      account: { code: l.accountCode, movement: l.debit > 0 ? 'Debit' : 'Credit' },
      ...(l.thirdPartyDocument ? { customer: { identification: l.thirdPartyDocument, branch_office: 0 } } : {}),
      description: (l.description ?? e.description).slice(0, 100),
      value: l.debit > 0 ? l.debit : l.credit,
    })),
    observations: `${e.type}-${e.number} ${e.description}`.slice(0, 500),
  }
}

export function alegraPayload(e: JournalForExport, accountMap: Record<string, number>, numberTemplateId?: number) {
  const unmapped = [...new Set(e.lines.map((l) => l.accountCode).filter((c) => accountMap[c] == null))]
  if (unmapped.length) return { error: `Faltan cuentas en el mapeo de Alegra: ${unmapped.join(', ')}.` }
  return {
    payload: {
      date: ymd(e.date),
      reference: `${e.type}-${e.number}`,
      observations: e.description.slice(0, 500),
      ...(numberTemplateId ? { numberTemplate: { id: numberTemplateId } } : {}),
      entries: e.lines.map((l) => ({ id: accountMap[l.accountCode], description: (l.description ?? '').slice(0, 200) || undefined, ...(l.debit > 0 ? { debit: l.debit } : { credit: l.credit }) })),
    },
  }
}

export function siigoConnector(env: IntegrationEnv): AccountingConnector {
  const base = env.SIIGO_API_URL ?? 'https://api.siigo.com'
  const configured = Boolean(env.SIIGO_USERNAME && env.SIIGO_ACCESS_KEY && env.SIIGO_PARTNER_ID && env.SIIGO_JOURNAL_DOCUMENT_ID)
  const docId = Number(env.SIIGO_JOURNAL_DOCUMENT_ID ?? 0)
  return {
    id: 'siigo', label: 'Siigo', configured,
    buildPayload: (e) => ({ payload: siigoPayload(e, docId) }),
    async push(e) {
      const payload = siigoPayload(e, docId)
      if (!configured) return { ok: true, mode: 'preparado', message: 'Siigo sin credenciales: carga preparada, no enviada.', payload }
      try {
        const auth = await fetch(`${base}/auth`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Partner-Id': env.SIIGO_PARTNER_ID! }, body: JSON.stringify({ username: env.SIIGO_USERNAME, access_key: env.SIIGO_ACCESS_KEY }), signal: AbortSignal.timeout(15_000) })
        const token = ((await auth.json().catch(() => ({}))) as { access_token?: string }).access_token
        if (!auth.ok || !token) return { ok: false, mode: 'enviado', message: `Siigo rechazó la autenticación (${auth.status}).`, payload }
        const res = await fetch(`${base}/v1/journals`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Partner-Id': env.SIIGO_PARTNER_ID!, Authorization: `Bearer ${token}`, 'Idempotency-Key': `${e.type}-${e.number}` }, body: JSON.stringify(payload), signal: AbortSignal.timeout(20_000) })
        const body = (await res.json().catch(() => ({}))) as { id?: string; name?: string; Errors?: { Message?: string }[] }
        return res.ok
          ? { ok: true, mode: 'enviado', ref: body.name ?? body.id, message: `Registrado en Siigo ${body.name ?? ''}`.trim(), payload }
          : { ok: false, mode: 'enviado', message: `Siigo respondió ${res.status}: ${body.Errors?.[0]?.Message ?? 'sin detalle'}`.slice(0, 300), payload }
      } catch (err) {
        return { ok: false, mode: 'enviado', message: `Sin respuesta de Siigo: ${(err as Error).message}`.slice(0, 300), payload }
      }
    },
  }
}

export function alegraConnector(env: IntegrationEnv): AccountingConnector {
  const base = env.ALEGRA_API_URL ?? 'https://api.alegra.com/api/v1'
  const configured = Boolean(env.ALEGRA_USER && env.ALEGRA_TOKEN)
  return {
    id: 'alegra', label: 'Alegra', configured,
    buildPayload: (e, opts) => alegraPayload(e, (opts?.accountMap as Record<string, number>) ?? {}, opts?.numberTemplateId as number | undefined),
    async push(e, opts) {
      const built = alegraPayload(e, (opts?.accountMap as Record<string, number>) ?? {}, opts?.numberTemplateId as number | undefined)
      if (built.error) return { ok: false, mode: 'preparado', message: built.error, payload: null }
      if (!configured) return { ok: true, mode: 'preparado', message: 'Alegra sin credenciales: carga preparada, no enviada.', payload: built.payload }
      try {
        const auth = Buffer.from(`${env.ALEGRA_USER}:${env.ALEGRA_TOKEN}`).toString('base64')
        const res = await fetch(`${base}/journals`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Basic ${auth}` }, body: JSON.stringify(built.payload), signal: AbortSignal.timeout(20_000) })
        const body = (await res.json().catch(() => ({}))) as { id?: number | string; message?: string }
        return res.ok
          ? { ok: true, mode: 'enviado', ref: body.id != null ? String(body.id) : undefined, message: `Registrado en Alegra (id ${body.id ?? '?'})`, payload: built.payload }
          : { ok: false, mode: 'enviado', message: `Alegra respondió ${res.status}: ${body.message ?? 'sin detalle'}`.slice(0, 300), payload: built.payload }
      } catch (err) {
        return { ok: false, mode: 'enviado', message: `Sin respuesta de Alegra: ${(err as Error).message}`.slice(0, 300), payload: built.payload }
      }
    },
  }
}

export function connectorFor(id: string, env: IntegrationEnv): AccountingConnector | null {
  return id === 'siigo' ? siigoConnector(env) : id === 'alegra' ? alegraConnector(env) : null
}
