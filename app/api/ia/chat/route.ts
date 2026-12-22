import Anthropic from '@anthropic-ai/sdk'
import { z } from 'zod'
import { apiGuard, audit } from '@/lib/authz'
import { parseBody, badRequest } from '@/lib/api'
import { buildBusinessContext } from '@/lib/ai-context'
import { rateLimit, sharedRateLimit } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

// Modelo configurable por variable de entorno; por defecto Claude Opus 5.5.
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-opus-5-5'
// Modelos que aceptan el respaldo automático del servidor ante un rechazo (fallbacks: 'default').
const SUPPORTS_FALLBACK = new Set(['claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5', 'claude-fable-5-1', 'claude-fable-5-2'])

// El cliente lee ANTHROPIC_API_KEY del entorno; nunca se escribe la clave en el código.
let client: Anthropic | null = null
const getClient = () => (client ??= new Anthropic())
const schema = z.object({
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().trim().min(1).max(4000) }))
    .min(1, { message: 'Escriba una pregunta.' })
    .max(20, { message: 'La conversación es demasiado larga; inicie una nueva.' }),
})

const SYSTEM = `Eres el asistente de negocio de CARSYSTEM 360° para Carsystem Repuestos S.A.S. (repuestos automotrices, Medellín).
Responde siempre en español, de forma breve y práctica, con viñetas cuando ayuden.
Usa ÚNICAMENTE los datos del bloque CONTEXTO. Si un dato no está, di "No registrado en el sistema"; nunca inventes cifras, clientes, precios ni fechas.
Los valores están en pesos colombianos (COP). No ajustes inventario ni prometas acciones: sugiere qué hacer y en qué módulo.
Puedes redactar mensajes para clientes (WhatsApp, correo) con tono cordial y profesional, sin datos que no estén en el contexto.`

/** Asistente de IA con contexto real del negocio, limitado a lo que el rol del usuario puede ver (ai.use). */
export async function POST(req: Request) {
  const g = await apiGuard('ai.use')
  if (!g.ok) return g.response
  // Controla el gasto de la IA: 15 preguntas por minuto y 150 por día por usuario.
  const porMinuto = rateLimit(`ia-chat:${g.user.id}`, 15, 60_000)
  const porDia = porMinuto.ok ? await sharedRateLimit(`ia-chat-dia:${g.user.id}`, 150, 24 * 3_600_000) : porMinuto
  if (!porDia.ok) return badRequest(`Llegó al límite de consultas a la IA. Intente en ${porDia.retryAfterSec} s.`, 429)
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  if (!process.env.ANTHROPIC_API_KEY) return badRequest('El servicio de IA no está configurado.', 503)

  let context: string
  try {
    context = await buildBusinessContext(g.user)
  } catch (e) {
    console.error('IA: error armando contexto', e)
    return badRequest('No se pudo leer la información del negocio para el asistente.', 500)
  }

  const last = body.data.messages.at(-1)?.content ?? ''
  await audit(g.user, 'CONSULTA_IA', 'Assistant', undefined, { pregunta: last.slice(0, 200) })

  // Respuesta en streaming: se reenvían al navegador solo los fragmentos de texto.
  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      try {
        const fallback = SUPPORTS_FALLBACK.has(MODEL)
        const claude = getClient().beta.messages.stream({
          model: MODEL,
          max_tokens: 4000,
          ...(fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
          thinking: { type: 'adaptive' },
          output_config: { effort: 'low' },
          system: [
            { type: 'text', text: SYSTEM, cache_control: { type: 'ephemeral' } },
            { type: 'text', text: `CONTEXTO:\n${context}` },
          ],
          messages: body.data.messages,
        })
        claude.on('text', (delta) => controller.enqueue(encoder.encode(delta)))
        const final = await claude.finalMessage()
        if (final.stop_reason === 'refusal') {
          controller.enqueue(encoder.encode('\n\n[El asistente no puede responder esta solicitud. Reformule la pregunta.]'))
        } else if (final.stop_reason === 'max_tokens') {
          controller.enqueue(encoder.encode('\n\n[Respuesta recortada por longitud. Pida un resumen más corto.]'))
        }
      } catch (e) {
        if (e instanceof Anthropic.AuthenticationError) console.error('IA: ANTHROPIC_API_KEY inválida')
        else if (e instanceof Anthropic.RateLimitError) console.error('IA: límite de uso alcanzado')
        else if (e instanceof Anthropic.APIError) console.error('IA: error de la API de Claude', e.status, e.message)
        else console.error('IA: error durante la transmisión', e)
        const msg =
          e instanceof Anthropic.RateLimitError
            ? 'El asistente está recibiendo muchas consultas. Intente de nuevo en un minuto.'
            : 'Se interrumpió la respuesta del servicio de IA.'
        controller.enqueue(encoder.encode(`\n\n[${msg}]`))
      } finally {
        controller.close()
      }
    },
  })
  return new Response(stream, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' } })
}
