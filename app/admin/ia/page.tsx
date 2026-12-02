import type { Metadata } from 'next'
import Link from 'next/link'
import { requireStaff } from '@/lib/authz'
import { buildAlerts, type AlertGroup } from '@/lib/ai-context'
import { LoadError, ModuleHeader, Pill } from '@/components/admin/module-ui'
import { AssistantChat } from './assistant-chat'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'IA y Automatizaciones' }

export default async function IaPage() {
  const user = await requireStaff('ai.use', '/admin/ia')
  let alerts: AlertGroup[] = []
  let failed = false
  try {
    alerts = await buildAlerts(user)
  } catch (e) {
    console.error('No se pudieron calcular las alertas', e)
    failed = true
  }
  const total = alerts.reduce((s, g) => s + g.items.length, 0)

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <ModuleHeader
        icon="Bot"
        title="IA y Automatizaciones"
        description={`Alertas automáticas calculadas en cada visita sobre los datos reales (${total} caso(s) según su rol) y un asistente de IA que responde con esa misma información.`}
      />
      <div className="grid gap-6 lg:grid-cols-5">
        <section className="space-y-4 lg:col-span-2" aria-label="Alertas automáticas">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Alertas automáticas</h2>
          {failed ? (
            <LoadError what="las alertas" />
          ) : alerts.length === 0 ? (
            <p className="surface-card rounded-xl p-4 text-sm text-muted-foreground">Su rol no tiene módulos con alertas.</p>
          ) : (
            alerts.map((g) => (
              <div key={g.key} className="surface-card rounded-xl p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold">{g.title}</p>
                    <p className="text-xs text-muted-foreground">{g.description}</p>
                  </div>
                  <Pill tone={g.items.length ? g.tone : 'turquoise'}>{g.items.length ? g.items.length : 'Al día'}</Pill>
                </div>
                {g.items.length > 0 && (
                  <ul className="mt-3 space-y-1.5">
                    {g.items.slice(0, 5).map((i) => (
                      <li key={i.id} className="text-xs">
                        <span className="font-medium">{i.label}</span>
                        <span className="block text-muted-foreground">{i.detail}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <Link href={g.href} className="mt-3 inline-block text-xs font-medium text-accent hover:underline">
                  {g.items.length > 5 ? `Ver los ${g.items.length} en el módulo →` : 'Ir al módulo →'}
                </Link>
              </div>
            ))
          )}
        </section>
        <section className="lg:col-span-3" aria-label="Asistente de IA">
          <AssistantChat />
        </section>
      </div>
    </div>
  )
}
