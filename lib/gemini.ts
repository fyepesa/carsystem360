// Llamada genérica a Gemini (Google AI Studio) con salida JSON y esquema.
// Mismo criterio que la bandeja: modelo principal y alterno, un reintento ante 429/500/503.
export async function geminiJson(system: string, text: string, responseSchema: Record<string, unknown>): Promise<{ data: unknown; model: string }> {
  const key = process.env.GEMINI_API_KEY
  if (!key) throw new Error('GEMINI_API_KEY no configurada')
  const models = [...new Set([process.env.GEMINI_MODEL || 'gemini-3.8-flash', process.env.GEMINI_FALLBACK_MODEL || 'gemini-3.6-flash'])]
  const errors: string[] = []
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: 'user', parts: [{ text }] }],
            generationConfig: { temperature: 0, maxOutputTokens: 2048, responseMimeType: 'application/json', responseSchema },
          }),
          signal: AbortSignal.timeout(20_000),
        })
        if (!res.ok) throw new Error(`Gemini HTTP ${res.status} (${model})`)
        const body = (await res.json()) as { candidates?: { content?: { parts?: { text?: string }[] } }[] }
        const out = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
        if (!out) throw new Error(`Gemini sin contenido (${model})`)
        return { data: JSON.parse(out), model }
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'error'
        errors.push(msg)
        if (!/HTTP (429|500|503)/.test(msg)) break
        if (attempt === 0) await new Promise((r) => setTimeout(r, 1500))
      }
    }
  }
  throw new Error(errors.join(' | ').slice(0, 500))
}
