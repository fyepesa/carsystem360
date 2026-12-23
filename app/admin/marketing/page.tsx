import type { Metadata } from 'next'
import Link from 'next/link'
import { requireStaff } from '@/lib/authz'
import { can } from '@/lib/rbac'
import { CAMPAIGN_CHANNELS, CAMPAIGN_TYPES, opts } from '@/lib/catalogs'
import { ActionDialog } from '@/components/admin/action-dialog'
import { ModuleHeader, RoleActions } from '@/components/admin/module-ui'
import { CampaignsTab } from '@/components/admin/marketing/campaigns-tab'
import { PostsTab } from '@/components/admin/marketing/posts-tab'
import { currentMonth, isMonth } from '@/lib/meses'
import { RfmTab } from '@/components/admin/marketing/rfm-tab'
import { OffersTab } from '@/components/admin/marketing/offers-tab'
import { RemindersTab } from '@/components/admin/marketing/reminders-tab'
import { ContentTab } from '@/components/admin/marketing/content-tab'
import { EmailTab } from '@/components/admin/marketing/email-tab'

export const dynamic = 'force-dynamic'
export const maxDuration = 60
export const metadata: Metadata = { title: 'Marketing y Campañas' }

const TABS = [
  { id: 'campanas', label: 'Campañas y ROAS' },
  { id: 'publicaciones', label: 'Publicaciones' },
  { id: 'rfm', label: 'Cartera RFM' },
  { id: 'ofertas', label: 'Precios y oferta' },
  { id: 'recordatorios', label: 'Recordatorios A/B' },
  { id: 'email', label: 'E-mail marketing' },
  { id: 'contenidos', label: 'Contenidos e IA' },
] as const
type TabId = (typeof TABS)[number]['id']

export default async function MarketingPage({ searchParams }: { searchParams: Promise<{ vista?: string; mes?: string }> }) {
  const user = await requireStaff('marketing.view', '/admin/marketing')
  const canManage = can(user, 'marketing.manage')
  const canRfm = can(user, 'marketing.rfm')
  const canPromo = can(user, 'pricing.promotions')
  const { vista, mes } = await searchParams
  const visible = TABS.filter((t) => t.id !== 'rfm' || canRfm)
  const tab: TabId = (visible.find((t) => t.id === vista)?.id ?? 'campanas') as TabId

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <ModuleHeader
        icon="Megaphone"
        title="Marketing y Campañas"
        description="Campañas con su retorno, calendario de publicaciones, cartera de clientes, precios por segmento, recordatorios de seguimiento, e-mail marketing y contenidos de la IA."
        actions={
          canManage && tab === 'campanas' ? (
            <ActionDialog
              label="Registrar campaña"
              title="Registrar campaña"
              description="El código se asigna automáticamente. Con un código de enlace, las solicitudes que lleguen por /catalogo?c=CÓDIGO quedan atribuidas a la campaña."
              endpoint="/api/marketing/campanas"
              icon="send"
              fields={[
                { name: 'name', label: 'Nombre de la campaña', required: true, full: true },
                { name: 'channel', label: 'Canal', type: 'select', required: true, options: opts(CAMPAIGN_CHANNELS) },
                { name: 'type', label: 'Tipo', type: 'select', required: true, options: opts(CAMPAIGN_TYPES) },
                { name: 'startDate', label: 'Fecha de inicio', type: 'date', required: true },
                { name: 'endDate', label: 'Fecha de fin', type: 'date' },
                { name: 'investment', label: 'Inversión (COP)', type: 'number', min: 0, defaultValue: '0' },
                { name: 'codigoEnlace', label: 'Código del enlace (?c=)', placeholder: 'LANZA-CS360', hint: 'Letras, números y guiones.' },
                { name: 'objective', label: 'Objetivo', type: 'textarea', full: true },
              ]}
              submitLabel="Registrar campaña"
            />
          ) : undefined
        }
      />

      <nav aria-label="Vistas de Marketing" className="flex flex-wrap gap-2">
        {visible.map((t) => (
          <Link
            key={t.id}
            href={t.id === 'campanas' ? '/admin/marketing' : `/admin/marketing?vista=${t.id}`}
            aria-current={tab === t.id ? 'page' : undefined}
            className={`rounded-full border px-4 py-1.5 text-sm font-medium transition ${tab === t.id ? 'border-transparent bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      <RoleActions
        items={[
          { label: 'Consultar campañas', allowed: true },
          { label: 'Gestionar campañas, publicaciones, umbral y recordatorios', allowed: canManage },
          { label: 'Enviar e-mail marketing y registrar autorizaciones', allowed: canManage },
          { label: 'Cambiar descuentos y oferta', allowed: canPromo },
          { label: 'Ver cartera RFM', allowed: canRfm },
        ]}
      />

      {tab === 'campanas' && <CampaignsTab canManage={canManage} />}
      {tab === 'publicaciones' && <PostsTab month={isMonth(mes) ? mes : currentMonth()} canManage={canManage} />}
      {tab === 'rfm' && canRfm && <RfmTab />}
      {tab === 'ofertas' && <OffersTab canEdit={canPromo} />}
      {tab === 'recordatorios' && <RemindersTab canManage={canManage} />}
      {tab === 'email' && <EmailTab canManage={canManage} canRfm={canRfm} userEmail={user.email} />}
      {tab === 'contenidos' && <ContentTab canManage={canManage} />}
    </div>
  )
}
