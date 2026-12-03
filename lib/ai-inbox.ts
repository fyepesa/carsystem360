// Clasificación de urgencia y borrador para la bandeja del asesor.
// Proveedor principal: Gemini (Google AI Studio, plan gratuito) con GEMINI_API_KEY.
// Respaldo: Claude si hay ANTHROPIC_API_KEY; si ninguno responde, reglas y plantilla segura.
// Solo se envía el expediente mínimo del caso (sin nombre, teléfono ni correo del cliente).
import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { prisma } from '@/lib/db'
import {
  PROMPT_VERSION, SYSTEM_PROMPT, buildCaseText, finalizeTriage, setTag, triageOutputSchema,
  type CaseFile, type TriageDecision, type TriageOutput,
} from '@/lib/ai-inbox-rules'

export type Provider = 'gemini' | 'claude' | 'reglas'

export interface TriageResult extends TriageDecision {
  proveedor: Provider
  modelo: string
  version: string
  errores: string[]
}

const GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    urgencia: { type: 'STRING', enum: ['ALTA', 'MEDIA', 'BAJA'] },
    justificacion: { type: 'STRING' },
    borrador: { type: 'STRING' },
  },
  required: ['urgencia', 'justificacion', 'borrador'],
  propertyOrdering: ['urgencia', 'justificacion', 'borrador'],
}

async function callGemini(caseText: string): Promise<{ out: TriageOutput; model: string }> {
  // Modelo principal y alterno (GEMINI_FALLBACK_MODEL). Ante «alta demanda» (503) o cuota (429) se reintenta una vez.
  const models = [process.env.GEMINI_MODEL || 'gemini-3.8-flash', process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.6-flash']
  const errors: string[] = []
  for (const model of [...new Set(models)]) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await callGeminiModel(caseText, model)
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'error'
        errors.push(msg)
        if (!/HTTP (429|500|503)/.test(msg)) break
        if (attempt === 0) await new Promise((r) => setTimeout(r, 1500))
      }
    }
  }
  throw new Error(errors.join(' | ').slice(0, 600))
}

async function callGeminiModel(caseText: string, model: string): Promise<{ out: TriageOutput; model: string }> {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new Error('GEMINI_API_KEY no configurada')
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: caseText }] }],
      generationConfig: {
        temperature: 0.2,
        // Margen para el razonamiento interno del modelo más el JSON de salida.
        maxOutputTokens: 4096,
        responseMimeType: 'application/json',
        responseSchema: GEMINI_SCHEMA,
      },
    }),
    signal: AbortSignal.timeout(20_000),
  })
  if (!res.ok) {
    // Se guarda el mensaje de Google (sin la clave) para diagnosticar modelo inexistente, cuota o permisos.
    const err = (await res.json().catch(() => null)) as { error?: { status?: string; message?: string } } | null
    throw new Error(`Gemini HTTP ${res.status} (${model})${err?.error ? `: ${err.error.status ?? ''} ${(err.error.message ?? '').slice(0, 200)}` : ''}`)
  }
  const data = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[] }
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
  if (!text) throw new Error(`Gemini sin contenido (${data.candidates?.[0]?.finishReason ?? 'sin candidatos'})`)
  return { out: triageOutputSchema.parse(JSON.parse(text)), model }
}

async function callClaude(caseText: string): Promise<{ out: TriageOutput; model: string }> {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY no configurada')
  const model = process.env.ANTHROPIC_MODEL || 'claude-opus-5-5'
  const client = new Anthropic({ timeout: 30_000, maxRetries: 1 })
  const res = await client.messages.parse({
    model,
    max_tokens: 2048,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: caseText }],
    output_config: { effort: 'low', format: zodOutputFormat(triageOutputSchema) },
  })
  if (res.stop_reason === 'refusal') throw new Error('Claude rechazó la solicitud')
  if (!res.parsed_output) throw new Error(`Claude sin salida válida (${res.stop_reason})`)
  return { out: res.parsed_output, model }
}

/** Clasifica un caso. Nunca lanza error: si todo falla, responde con reglas y plantilla. */
export async function triageCase(c: CaseFile): Promise<TriageResult> {
  const caseText = buildCaseText(c)
  const errores: string[] = []
  const attempts: [Provider, (t: string) => Promise<{ out: TriageOutput; model: string }>][] = []
  if (process.env.GEMINI_API_KEY) attempts.push(['gemini', callGemini])
  if (process.env.ANTHROPIC_API_KEY) attempts.push(['claude', callClaude])
  for (const [proveedor, call] of attempts) {
    try {
      const { out, model } = await call(caseText)
      return { ...finalizeTriage(c, out), proveedor, modelo: model, version: PROMPT_VERSION, errores }
    } catch (e) {
      errores.push(`${proveedor}: ${e instanceof Error ? e.message : 'error'}`)
    }
  }
  return { ...finalizeTriage(c, null), proveedor: 'reglas', modelo: 'reglas', version: PROMPT_VERSION, errores }
}

/** Carga el expediente mínimo de una interacción abierta. */
export async function loadCase(interactionId: string): Promise<{ case: CaseFile; tags: string | null; code: string } | null> {
  const i = await prisma.interaction.findUnique({
    where: { id: interactionId },
    select: {
      code: true, channel: true, occurredAt: true, notes: true, tags: true,
      customer: { select: { type: true } },
      product: { select: { sku: true, name: true, stockOnHand: true, stockReserved: true } },
    },
  })
  if (!i || !i.product) return null
  // notes = "N × SKU + N × SKU · Vehículo: X · mensaje" (la primera referencia es la del producto de la interacción)
  const parts = (i.notes ?? '').split(' · ')
  const [firstLine, ...otherLines] = (parts[0] ?? '').split(' + ')
  const qty = Number(/^(\d+)\s*×/.exec(firstLine ?? '')?.[1] ?? 1)
  const vehPart = parts.find((p) => p.startsWith('Vehículo: '))
  const resto = parts.filter((p, idx) => idx > 0 && p !== vehPart).join(' · ')
  const mensaje = [otherLines.length ? `También pide: ${otherLines.join(', ')}.` : '', resto].filter(Boolean).join(' ') || null
  return {
    code: i.code,
    tags: i.tags,
    case: {
      codigo: i.code, canal: i.channel, tipoCliente: i.customer?.type ?? 'PARTICULAR',
      sku: i.product.sku, producto: i.product.name, cantidad: qty,
      disponible: i.product.stockOnHand - i.product.stockReserved,
      vehiculo: vehPart ? vehPart.slice('Vehículo: '.length) : null, mensaje,
      horasEsperando: (Date.now() - i.occurredAt.getTime()) / 3_600_000,
    },
  }
}

/** Analiza una interacción y guarda urgencia (en tags) y el resultado completo (IntegrationEvent provider 'ia'). */
export async function analyzeInteraction(interactionId: string): Promise<(TriageResult & { codigo: string }) | null> {
  const loaded = await loadCase(interactionId)
  if (!loaded) return null
  const r = await triageCase(loaded.case)
  await prisma.$transaction([
    prisma.interaction.update({ where: { id: interactionId }, data: { tags: setTag(loaded.tags, 'urgencia', r.urgencia) } }),
    prisma.integrationEvent.create({
      data: {
        provider: 'ia', eventType: 'bandeja.clasificacion', status: r.proveedor === 'reglas' ? 'REGLAS' : 'OK', reference: loaded.code,
        payload: {
          interactionId, urgencia: r.urgencia, justificacion: r.justificacion, borrador: r.borrador, alertas: r.alertas,
          proveedor: r.proveedor, modelo: r.modelo, version: r.version, errores: r.errores,
        },
      },
    }),
  ])
  return { ...r, codigo: loaded.code }
}
