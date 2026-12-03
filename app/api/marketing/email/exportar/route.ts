import { apiGuard, audit } from '@/lib/authz'
import { serverError } from '@/lib/api'
import { loadAudience } from '@/lib/email-marketing'
import { ESTADO_ENVIO_LABEL } from '@/lib/email-marketing-rules'

export const dynamic = 'force-dynamic'

const cell = (v: string | null) => {
  const s = (v ?? '').replace(/"/g, '""')
  // Evita que Excel interprete fórmulas (=, +, -, @) al abrir el archivo.
  return `"${/^[=+\-@]/.test(s) ? `'${s}` : s}"`
}

/** Exporta en CSV solo los clientes autorizados (para importarlos en Brevo, Mailchimp u otra herramienta). */
export async function GET() {
  const g = await apiGuard('marketing.manage')
  if (!g.ok) return g.response
  try {
    const rows = (await loadAudience(false)).filter((r) => r.estado === 'apto')
    const csv = [
      'codigo,nombre,tipo,ciudad,correo,estado',
      ...rows.map((r) => [r.codigo, r.nombre, r.tipo, r.ciudad, r.correo, ESTADO_ENVIO_LABEL[r.estado]].map(cell).join(',')),
    ].join('\r\n')
    await audit(g.user, 'EXPORTAR_BASE_EMAIL', 'Customer', undefined, { registros: rows.length })
    return new Response(`﻿${csv}`, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="clientes-autorizados-${new Date().toISOString().slice(0, 10)}.csv"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (e) {
    return serverError('Error exportando la base de e-mail marketing', e)
  }
}
