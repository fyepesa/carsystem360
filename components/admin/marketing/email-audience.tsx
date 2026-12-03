'use client'

import { useMemo, useState } from 'react'
import { Download, Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { ActionDialog } from '@/components/admin/action-dialog'
import { Pill, type PillTone } from '@/components/admin/module-ui'
import { ESTADO_ENVIO_LABEL, MEDIOS_AUTORIZACION, type EstadoEnvio } from '@/lib/email-marketing-rules'

export interface AudienceItem {
  id: string
  codigo: string
  nombre: string
  tipo: string
  ciudad: string | null
  correo: string | null
  rfm: string | null
  estado: EstadoEnvio
  autorizacion: string | null
}

const TONE: Record<EstadoEnvio, PillTone> = {
  apto: 'turquoise', sin_autorizacion: 'orange', dado_de_baja: 'red', sin_correo: 'muted', correo_invalido: 'red', inactivo: 'muted',
}

const fieldClass =
  'flex h-10 rounded-lg border border-input bg-background px-3 py-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/** Base completa de clientes con su correo y si pueden recibir promociones. */
export function EmailAudience({ rows, canManage }: { rows: AudienceItem[]; canManage: boolean }) {
  const [q, setQ] = useState('')
  const [estado, setEstado] = useState<'' | EstadoEnvio>('')
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    return rows.filter(
      (r) => (!estado || r.estado === estado) && (!t || `${r.codigo} ${r.nombre} ${r.correo ?? ''} ${r.ciudad ?? ''}`.toLowerCase().includes(t)),
    )
  }, [rows, q, estado])
  const showRfm = rows.some((r) => r.rfm !== null)

  return (
    <section className="surface-card overflow-hidden">
      <div className="flex flex-wrap items-end gap-3 px-6 py-4">
        <div className="mr-auto">
          <h2 className="text-base font-semibold">Base de clientes ({rows.length})</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Todos los clientes con su correo. Solo los «Autorizados» reciben promociones.</p>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar nombre, correo, ciudad" className="w-56 pl-9" aria-label="Buscar cliente" />
        </div>
        <select className={fieldClass} value={estado} onChange={(e) => setEstado(e.target.value as EstadoEnvio | '')} aria-label="Filtrar por estado">
          <option value="">Todos los estados</option>
          {(Object.keys(ESTADO_ENVIO_LABEL) as EstadoEnvio[]).map((k) => <option key={k} value={k}>{ESTADO_ENVIO_LABEL[k]}</option>)}
        </select>
        {canManage && (
          <Button asChild variant="outline" size="sm">
            <a href="/api/marketing/email/exportar"><Download /> Exportar autorizados (CSV)</a>
          </Button>
        )}
      </div>
      {shown.length === 0 ? (
        <p className="px-6 pb-6 text-sm text-muted-foreground">No hay clientes con ese filtro.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" style={{ minWidth: 900 }}>
            <thead className="bg-muted/60 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                {['Cliente', 'Tipo / ciudad', 'Correo', ...(showRfm ? ['RFM'] : []), 'Estado', ...(canManage ? ['Acción'] : [])].map((c, i) => (
                  <th key={c} className={`py-3 font-semibold ${i === 0 ? 'pl-6 pr-4' : 'px-4'}`}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="border-t border-border/60 align-top hover:bg-muted/40">
                  <td className="py-3 pl-6 pr-4 text-xs"><p className="font-medium">{r.nombre}</p><p className="font-mono text-muted-foreground">{r.codigo}</p></td>
                  <td className="px-4 py-3 text-xs"><p>{r.tipo === 'TALLER' ? 'Taller' : 'Particular'}</p><p className="text-muted-foreground">{r.ciudad ?? '—'}</p></td>
                  <td className="px-4 py-3 text-xs">{r.correo ?? <span className="text-muted-foreground">Sin correo</span>}</td>
                  {showRfm && <td className="px-4 py-3 text-xs">{r.rfm}</td>}
                  <td className="px-4 py-3 text-xs">
                    <Pill tone={TONE[r.estado]}>{ESTADO_ENVIO_LABEL[r.estado]}</Pill>
                    {r.autorizacion && <p className="mt-1 max-w-[16rem] text-[11px] text-muted-foreground">{r.autorizacion}</p>}
                  </td>
                  {canManage && (
                    <td className="px-4 py-3">
                      {r.estado === 'apto' ? (
                        <ActionDialog
                          label="Retirar"
                          title={`Retirar autorización de ${r.nombre}`}
                          description="Úselo cuando el cliente pida por teléfono, WhatsApp o en mostrador que no le envíen más promociones. No afecta los recordatorios de sus cotizaciones."
                          endpoint="/api/marketing/email/autorizacion"
                          fixed={{ customerId: r.id, estado: 'retirado' }}
                          fields={[{ name: 'soporte', label: 'Cómo lo pidió (opcional)', full: true }]}
                          submitLabel="Retirar autorización"
                          icon="power"
                          variant="outline"
                          size="sm"
                        />
                      ) : r.estado !== 'inactivo' ? (
                        <ActionDialog
                          label="Registrar autorización"
                          title={`Autorización de ${r.nombre}`}
                          description="Regístrela solo si el cliente aceptó expresamente recibir ofertas por correo y usted puede mostrar el soporte (Ley 1581 de 2012). Queda auditado quién la registró y cuándo."
                          endpoint="/api/marketing/email/autorizacion"
                          fixed={{ customerId: r.id, estado: 'autorizado' }}
                          fields={[
                            { name: 'correo', label: 'Correo', type: 'email', required: !r.correo, defaultValue: r.correo ?? '', full: true },
                            { name: 'medio', label: 'Medio de la autorización', type: 'select', required: true, options: MEDIOS_AUTORIZACION.map((m) => ({ value: m, label: m })) },
                            { name: 'soporte', label: 'Soporte', required: true, placeholder: 'Ej.: WhatsApp del 3/12, 10:40 a. m.' },
                          ]}
                          submitLabel="Registrar"
                          icon="check"
                          variant="outline"
                          size="sm"
                        />
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
