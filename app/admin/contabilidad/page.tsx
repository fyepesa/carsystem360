import type { Metadata } from 'next'
import Link from 'next/link'
import { requireStaff } from '@/lib/authz'
import { hasPermission } from '@/lib/rbac'
import { ModuleHeader, RoleActions } from '@/components/admin/module-ui'
import { ActionDialog } from '@/components/admin/action-dialog'
import { syncPending } from '@/lib/contabilidad/sincronizar'
import { ResumenTab } from '@/components/admin/contabilidad/resumen-tab'
import { ComprobantesTab } from '@/components/admin/contabilidad/comprobantes-tab'
import { InformesTab } from '@/components/admin/contabilidad/informes-tab'
import { PucTab } from '@/components/admin/contabilidad/puc-tab'
import { TercerosTab } from '@/components/admin/contabilidad/terceros-tab'
import { ImpuestosTab } from '@/components/admin/contabilidad/impuestos-tab'
import { FacturacionTab } from '@/components/admin/contabilidad/facturacion-tab'
import { CierresTab } from '@/components/admin/contabilidad/cierres-tab'
import { ParametrosTab } from '@/components/admin/contabilidad/parametros-tab'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Contabilidad' }

const TABS = [
  { id: 'resumen', label: 'Resumen' },
  { id: 'comprobantes', label: 'Comprobantes' },
  { id: 'informes', label: 'Libros e informes' },
  { id: 'puc', label: 'Plan de cuentas' },
  { id: 'terceros', label: 'Terceros' },
  { id: 'impuestos', label: 'Impuestos y retenciones' },
  { id: 'facturacion', label: 'Facturación electrónica' },
  { id: 'cierres', label: 'Cierres' },
  { id: 'parametros', label: 'Parametrización e integraciones' },
] as const

type SP = { vista?: string; desde?: string; hasta?: string; informe?: string; cuenta?: string; tercero?: string; tipo?: string; q?: string }

/**
 * Contabilidad (Fase B): partida doble sobre el PUC, comprobantes automáticos desde ventas, pagos y compras, impuestos,
 * libros, estados financieros, cierres, factura electrónica (resoluciones y proveedor) e integración con Siigo y Alegra.
 * La emisión de facturas vive en Ventas y pedidos y las cuentas por pagar en Proveedores y compras: aquí se lleva el libro.
 */
export default async function ContabilidadPage({ searchParams }: { searchParams: Promise<SP> }) {
  const user = await requireStaff('accounting.view', '/admin/contabilidad')
  const sp = await searchParams
  const tab = TABS.find((t) => t.id === sp.vista)?.id ?? 'resumen'
  const canManage = hasPermission(user.role, 'accounting.manage')
  const canClose = hasPermission(user.role, 'accounting.close')

  // Al entrar se contabiliza lo pendiente (idempotente): pagos recibidos y facturas aceptadas sin comprobante.
  let sync: Awaited<ReturnType<typeof syncPending>> | null = null
  try {
    sync = await syncPending({ id: user.id, name: 'Sistema' })
  } catch (e) {
    console.error('No se pudo contabilizar lo pendiente', e)
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <ModuleHeader
        icon="Calculator"
        title="Contabilidad"
        description="Plan de cuentas, comprobantes automáticos y manuales, impuestos, libros, estados financieros, cierres y factura electrónica."
        actions={canManage ? <ActionDialog label="Contabilizar pendientes" title="Contabilizar pendientes" description="Genera los comprobantes de los pagos recibidos y de los documentos aceptados que aún no los tengan. Se puede repetir sin duplicar." endpoint="/api/contabilidad/sincronizar" icon="check" variant="outline" submitLabel="Contabilizar" fields={[]} /> : undefined}
      />
      <RoleActions items={[
        { label: 'Consultar libros e informes', allowed: true },
        { label: 'Notas contables y parametrización', allowed: canManage },
        { label: 'Cerrar periodos', allowed: canClose },
        { label: 'Emitir facturas (en Ventas y pedidos)', allowed: hasPermission(user.role, 'invoicing.issue') },
        { label: 'Cuentas por pagar (en Compras)', allowed: hasPermission(user.role, 'payables.manage') },
      ]} />
      <nav aria-label="Vistas" className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <Link
            key={t.id}
            href={t.id === 'resumen' ? '/admin/contabilidad' : `/admin/contabilidad?vista=${t.id}`}
            aria-current={tab === t.id ? 'page' : undefined}
            className={`rounded-full border px-4 py-1.5 text-sm font-medium transition ${tab === t.id ? 'border-transparent bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {sync && sync.errores.length > 0 && (
        <p className="surface-card border-l-4 border-orange p-4 text-sm" role="status">
          Hay documentos sin contabilizar: {sync.errores.slice(0, 3).join(' · ')}{sync.errores.length > 3 ? ` y ${sync.errores.length - 3} más` : ''}.
        </p>
      )}
      {tab === 'resumen' && <ResumenTab />}
      {tab === 'comprobantes' && <ComprobantesTab canManage={canManage} tipo={sp.tipo} q={sp.q} />}
      {tab === 'informes' && <InformesTab sp={sp} />}
      {tab === 'puc' && <PucTab canManage={canManage} q={sp.q} />}
      {tab === 'terceros' && <TercerosTab canManage={canManage} q={sp.q} />}
      {tab === 'impuestos' && <ImpuestosTab canManage={canManage} />}
      {tab === 'facturacion' && <FacturacionTab canManage={canManage} />}
      {tab === 'cierres' && <CierresTab canClose={canClose} />}
      {tab === 'parametros' && <ParametrosTab canManage={canManage} />}
    </div>
  )
}
