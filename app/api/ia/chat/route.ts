import { z } from 'zod'
import { apiGuard, audit } from '@/lib/authz'
import { parseBody, badRequest } from '@/lib/api'
import { buildBusinessContext } from '@/lib/ai-context'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const MODEL = 'gpt-5.4-mini'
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
  const body = await parseBody(req, schema)
  if (!body.ok) return body.response
  if (!process.env.ABACUSAI_API_KEY) return badRequest('El servicio de IA no está configurado.', 503)

  let context: string
  try {
    context = await buildBusinessContext(g.user)
  } catch (e) {
    console.error('IA: error armando contexto', e)
    return badRequest('No se pudo leer la información del negocio para el asistente.', 500)
  }

  const messages = [{ role: 'system', content: `${SYSTEM}\n\nCONTEXTO:\n${context}` }, ...body.data.messages]
  let upstream: Response
  try {
    upstream = await fetch('https://apps.abacus.ai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.ABACUSAI_API_KEY}` },
      body: JSON.stringify({ model: MODEL, messages, stream: true, max_tokens: 1500, temperature: 0.2 }),
    })
  } catch (e) {
    console.error('IA: error de conexión con el modelo', e)
    return badRequest('No fue posible conectar con el servicio de IA.', 502)
  }
  if (!upstream.ok || !upstream.body) {
    console.error('IA: respuesta no válida del modelo', upstream.status, await upstream.text().catch(() => ''))
    return badRequest(`El servicio de IA respondió con error (${upstream.status}).`, 502)
  }

  const last = body.data.messages.at(-1)?.content ?? ''
  await audit(g.user, 'CONSULTA_IA', 'Assistant', undefined, { pregunta: last.slice(0, 200) })

  // Convierte el SSE del modelo en texto plano para el navegador.
  const reader = upstream.body.getReader()
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      let partial = ''
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          partial += decoder.decode(value, { stream: true })
          const lines = partial.split('\n')
          partial = lines.pop() ?? ''
          for (const line of lines) {
            if (!line.startsWith('data: ')) continue
            const data = line.slice(6).trim()
            if (data === '[DONE]') continue
            try {
              const text = JSON.parse(data)?.choices?.[0]?.delta?.content
              if (text) controller.enqueue(encoder.encode(text))
            } catch {
              // fragmento incompleto: se ignora
            }
          }
        }
      } catch (e) {
        console.error('IA: error durante la transmisión', e)
        controller.enqueue(encoder.encode('\n\n[Se interrumpió la respuesta del servicio de IA.]'))
      } finally {
        controller.close()
      }
    },
  })
  return new Response(stream, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' } })
}
