import type { Metadata } from 'next'
import Link from 'next/link'
import { requireStaff } from '@/lib/authz'
import { prisma } from '@/lib/db'
import { ADVISOR_GOAL_PREFIX } from '@/lib/metas'
import { hasPermission, can } from '@/lib/rbac'
import { formatDateTime, formatInt } from '@/lib/format'
import { SETTING_RULES } from '@/lib/settings'
import { ActionDialog } from '@/components/admin/action-dialog'
import { DataTable, LoadError, ModuleHeader, Pill, RoleActions } from '@/components/admin/module-ui'
import type { PillTone } from '@/components/admin/module-ui'
import { AuditoriaTab } from '@/components/admin/configuracion/auditoria-tab'
import type { AuditQuery } from '@/lib/auditoria'
import { MonitoreoTab } from '@/components/admin/configuracion/monitoreo-tab'
import { CanalesConfig } from '@/components/admin/canales/canales-config'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Configuración y Auditoría' }

const BATCH_TONE: Record<string, PillTone> = { COMPLETADO: 'turquoise', CON_ADVERTENCIAS: 'orange', ERROR: 'red', FALLIDO: 'red' }

export default async function ConfiguracionPage({ searchParams }: { searchParams: Promise<AuditQuery & { vista?: string }> }) {
  const user = await requireStaff('settings.view', '/admin/configuracion')
  const canManage = can(user, 'settings.manage')
  const canAudit = can(user, 'audit.view')
  const canChannels = can(user, 'channels.manage')
  const query = await searchParams
  const tabs = [{ id: 'parametros', label: 'Parámetros e importaciones' }, ...(canAudit ? [{ id: 'auditoria', label: 'Auditoría' }, { id: 'monitoreo', label: 'Monitoreo y respaldos' }] : []), ...(canChannels ? [{ id: 'canales', label: 'Canales de venta' }] : [])]
  const tab = tabs.find((t) => t.id === query.vista)?.id ?? 'parametros'
  const nav = (
    <nav aria-label="Vistas" className="flex flex-wrap gap-2">
      {tabs.map((t) => (
        <Link
          key={t.id}
          href={t.id === 'parametros' ? '/admin/configuracion' : `/admin/configuracion?vista=${t.id}`}
          aria-current={tab === t.id ? 'page' : undefined}
          className={`rounded-full border px-4 py-1.5 text-sm font-medium transition ${tab === t.id ? 'border-transparent bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  )
  if (tab === 'auditoria') {
    return (
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        <ModuleHeader icon="Settings" title="Configuración y Auditoría" description="Quién hizo cada acción, cuándo y sobre qué registro." />
        {nav}
        <AuditoriaTab query={query} />
      </div>
    )
  }
  if (tab === 'monitoreo') {
    return (
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        <ModuleHeader icon="Settings" title="Configuración y Auditoría" description="Errores del servidor con alertas por correo y campana, y respaldos diarios verificados con prueba de restauración." />
        {nav}
        <MonitoreoTab canManage={canManage} />
      </div>
    )
  }
  if (tab === 'canales') {
    return (
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        <ModuleHeader icon="Settings" title="Configuración y Auditoría" description="Tiendas en línea conectadas: credenciales, bodega que vende, avisos de pedidos y publicación de stock y precios." />
        {nav}
        <CanalesConfig canManage={canChannels} />
      </div>
    )
  }

  let settings: Awaited<ReturnType<typeof prisma.systemSetting.findMany>> = []
  let batches: Awaited<ReturnType<typeof prisma.importBatch.findMany>> = []
  let failed = false
  if (tab === 'parametros') try {
    const [s, b] = await Promise.all([
      prisma.systemSetting.findMany({ where: { NOT: [{ key: { startsWith: 'rbac.' } }, { key: { startsWith: ADVISOR_GOAL_PREFIX } }] }, orderBy: { key: 'asc' } }),
      prisma.importBatch.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }),
    ])
    settings = s
    batches = b
  } catch (err) {
    console.error('No se pudo cargar configuración', err)
    failed = true
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <ModuleHeader
        icon="Settings"
        title="Configuración y Auditoría"
        description="Parámetros generales del sistema, bitácora de acciones de los usuarios, importaciones de datos, monitoreo de errores y respaldos."
        actions={
          canManage ? (
            <ActionDialog label="Nuevo parámetro" title="Nuevo parámetro del sistema" endpoint="/api/configuracion" submitLabel="Crear parámetro"
              fields={[
                { name: 'key', label: 'Clave', required: true, placeholder: 'p. ej. empresa.telefono', hint: 'Minúsculas, números, punto y guion bajo.' },
                { name: 'value', label: 'Valor', required: true },
                { name: 'description', label: 'Descripción', full: true },
              ]} />
          ) : undefined
        }
      />
      <RoleActions items={[
        { label: 'Consultar parámetros', allowed: true },
        { label: 'Editar parámetros', allowed: canManage },
        { label: 'Ver auditoría', allowed: canAudit },
        { label: 'Conectar tiendas en línea', allowed: canChannels },
      ]} />
      {tabs.length > 1 && nav}
      {failed ? (
        <LoadError what="la configuración" />
      ) : (
        <>
          <DataTable
            title={`Parámetros del sistema (${settings.length})`}
            subtitle="La vigencia de cotizaciones se aplica automáticamente al crear una cotización sin fecha de vencimiento."
            columns={['Clave', 'Descripción', 'Valor', 'Última modificación', 'Acciones']}
            minWidth={820}
            empty="No hay parámetros registrados."
            rows={settings.map((s) => ({
              key: s.key,
              cells: [
                <span key="k" className="font-mono text-xs font-semibold">{s.key}</span>,
                <span key="d" className="text-xs">{s.description ?? SETTING_RULES?.[s.key]?.label ?? 'Sin descripción'}</span>,
                <span key="v" className="text-sm font-medium">{s.value}</span>,
                <span key="u" className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(s.updatedAt)}</span>,
                canManage ? (
                  <ActionDialog key="a" label="Editar" title={`Editar ${s.key}`} description={s.description ?? undefined} endpoint={`/api/configuracion/${encodeURIComponent(s.key)}`} method="PATCH" icon="check" variant="outline" size="sm" submitLabel="Guardar"
                    fields={[{ name: 'value', label: 'Valor', required: true, defaultValue: s.value, full: true }]} />
                ) : (
                  <span key="a" className="text-xs text-muted-foreground">Solo lectura</span>
                ),
              ],
            }))}
          />

          <DataTable
            title={`Importaciones de datos (${batches.length})`}
            subtitle="Cargas de archivos CSV con sus filas insertadas, omitidas y advertencias."
            columns={['Fecha', 'Archivo', 'Entidad', 'Origen', 'Filas', 'Insertadas', 'Actualizadas', 'Omitidas', 'Advertencias', 'Estado']}
            minWidth={1000}
            empty="No hay importaciones registradas."
            rows={batches.map((b) => ({
              key: b.id,
              cells: [
                <span key="f" className="whitespace-nowrap text-xs">{formatDateTime(b.createdAt)}</span>,
                <span key="n" className="font-mono text-xs">{b.fileName}</span>,
                <span key="e" className="text-xs">{b.entity}</span>,
                <span key="o" className="text-xs">{b.origin}</span>,
                <span key="t" className="text-xs">{formatInt(b.totalRows)}</span>,
                <span key="i" className="text-xs">{formatInt(b.inserted)}</span>,
                <span key="u" className="text-xs">{formatInt(b.updated)}</span>,
                <span key="s" className="text-xs">{formatInt(b.skipped)}</span>,
                <span key="w" className="text-xs">{formatInt(b.warningCount)}{b.errorCount ? ` · ${formatInt(b.errorCount)} errores` : ''}</span>,
                <Pill key="st" tone={BATCH_TONE?.[b.status] ?? 'muted'}>{b.status}</Pill>,
              ],
            }))}
          />
        </>
      )}
    </div>
  )
}
