// Usuarios y Roles › Empresas: solicitudes de registro y empresas de la plataforma (solo el administrador principal).
import Link from 'next/link'
import { Building2, FileText, ShoppingBag } from 'lucide-react'
import { basePrisma } from '@/lib/plataforma/tenancy'
import { DOCUMENT_KINDS, STORE_PLATFORMS, TAX_RESPONSIBILITIES, chamberAgeDays, documentRequirements, nitCheckDigit } from '@/lib/plataforma/registro-rules'
import { MODULES } from '@/lib/rbac'
import { formatDateTime } from '@/lib/format'
import { LoadError, Pill, type PillTone } from '@/components/admin/module-ui'
import { EmpresaAcciones, DocumentoAcciones } from '@/components/admin/plataforma/empresa-acciones'

const ESTADOS: Record<string, { label: string; tone: PillTone }> = {
  BORRADOR: { label: 'Sin radicar', tone: 'muted' },
  PENDIENTE: { label: 'Por revisar', tone: 'orange' },
  EN_CORRECCION: { label: 'En corrección', tone: 'electric' },
  APROBADA: { label: 'Aprobada', tone: 'turquoise' },
  RECHAZADA: { label: 'Rechazada', tone: 'red' },
  SUSPENDIDA: { label: 'Suspendida', tone: 'red' },
}
const FILTROS = [
  { id: 'revisar', label: 'Por revisar', estados: ['PENDIENTE'] },
  { id: 'correccion', label: 'En corrección', estados: ['EN_CORRECCION', 'BORRADOR'] },
  { id: 'activas', label: 'Activas', estados: ['APROBADA'] },
  { id: 'cerradas', label: 'Rechazadas y suspendidas', estados: ['RECHAZADA', 'SUSPENDIDA'] },
] as const

const tipo = (kind: string, person: string) => `${kind === 'EMPRESA' ? 'Empresa' : 'Comercio electrónico'} · ${person === 'NATURAL' ? 'natural' : 'jurídica'}`

export async function EmpresasTab({ filtro, empresaId }: { filtro?: string; empresaId?: string }) {
  try {
    return await render(filtro, empresaId)
  } catch (e) {
    console.error('No se pudieron cargar las empresas', e)
    return <LoadError what="las empresas (¿se aplicó la migración 2026-12-17-multiempresa.sql?)" />
  }
}

async function render(filtroId?: string, empresaId?: string) {
  const filtro = FILTROS.find((f) => f.id === filtroId) ?? FILTROS[0]
  const [counts, list, detail] = await Promise.all([
    basePrisma.company.groupBy({ by: ['status'], where: { isPrincipal: false }, _count: { _all: true } }),
    basePrisma.company.findMany({
      where: { isPrincipal: false, status: { in: [...filtro.estados] } },
      orderBy: [{ submittedAt: 'asc' }, { createdAt: 'desc' }],
      take: 100,
      select: { id: true, code: true, legalName: true, tradeName: true, kind: true, personType: true, documentType: true, documentNumber: true, city: true, status: true, submittedAt: true, createdAt: true },
    }),
    empresaId
      ? basePrisma.company.findUnique({
          where: { id: empresaId },
          include: {
            documents: { select: { id: true, kind: true, fileName: true, mimeType: true, size: true, status: true, note: true, uploadedAt: true }, orderBy: { uploadedAt: 'asc' } },
            events: { orderBy: { createdAt: 'desc' }, take: 30 },
          },
        })
      : null,
  ])
  const count = (estados: readonly string[]) => counts.filter((c) => estados.includes(c.status)).reduce((a, c) => a + c._count._all, 0)

  return (
    <div className="space-y-6">
      <section className="surface-card p-5 text-sm text-muted-foreground">
        Las empresas se registran en <span className="font-mono">/registro-empresa</span>. Cada una aprobada tiene su propio espacio de datos (esquema
        de PostgreSQL) y solo ve los módulos que usted habilite. Las empresas de comercio electrónico pueden ser persona natural con solo el RUT.
      </section>

      <nav aria-label="Filtro de empresas" className="flex flex-wrap gap-2">
        {FILTROS.map((f) => (
          <Link
            key={f.id}
            href={`/admin/usuarios?vista=empresas&filtro=${f.id}`}
            aria-current={filtro.id === f.id ? 'page' : undefined}
            className={`rounded-full border px-4 py-1.5 text-sm font-medium transition ${filtro.id === f.id ? 'border-transparent bg-primary text-primary-foreground' : 'bg-background hover:bg-muted'}`}
          >
            {f.label} <span className="ml-1 opacity-70">{count(f.estados)}</span>
          </Link>
        ))}
      </nav>

      <section className="surface-card overflow-hidden">
        {list.length === 0 ? (
          <p className="p-6 text-sm text-muted-foreground">No hay empresas en este estado.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-muted/60 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-5 py-3 font-semibold">Radicado</th>
                  <th className="px-4 py-3 font-semibold">Empresa</th>
                  <th className="px-4 py-3 font-semibold">Tipo</th>
                  <th className="px-4 py-3 font-semibold">Documento</th>
                  <th className="px-4 py-3 font-semibold">Ciudad</th>
                  <th className="px-4 py-3 font-semibold">Estado</th>
                  <th className="px-4 py-3 font-semibold">Radicada</th>
                </tr>
              </thead>
              <tbody>
                {list.map((c) => (
                  <tr key={c.id} className={`border-t ${c.id === empresaId ? 'bg-primary/5' : ''}`}>
                    <td className="px-5 py-3 font-mono text-xs">
                      <Link className="text-primary hover:underline" href={`/admin/usuarios?vista=empresas&filtro=${filtro.id}&empresa=${c.id}#detalle`}>
                        {c.code}
                      </Link>
                    </td>
                    <td className="px-4 py-3 font-medium">{c.tradeName || c.legalName}</td>
                    <td className="px-4 py-3">{tipo(c.kind, c.personType)}</td>
                    <td className="px-4 py-3 font-mono text-xs">
                      {c.documentType} {c.documentNumber}
                    </td>
                    <td className="px-4 py-3">{c.city}</td>
                    <td className="px-4 py-3">
                      <Pill tone={ESTADOS[c.status]?.tone ?? 'muted'}>{ESTADOS[c.status]?.label ?? c.status}</Pill>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{c.submittedAt ? formatDateTime(c.submittedAt) : 'Sin radicar'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {detail && !detail.isPrincipal && <Detalle c={detail} />}
    </div>
  )
}

type DetailCompany = NonNullable<Awaited<ReturnType<typeof basePrisma.company.findUnique>>> & {
  documents: { id: string; kind: string; fileName: string; mimeType: string; size: number; status: string; note: string | null; uploadedAt: Date }[]
  events: { id: string; action: string; userName: string | null; details: unknown; createdAt: Date }[]
}

function Detalle({ c }: { c: DetailCompany }) {
  const reqs = documentRequirements(c.kind, c.personType)
  const dvOk = c.documentType !== 'NIT' || (c.verificationDigit && nitCheckDigit(c.documentNumber) === c.verificationDigit)
  const chamberAge = c.chamberIssuedAt ? chamberAgeDays(c.chamberIssuedAt) : null
  const rows: [string, string | null | undefined][] = [
    ['Tipo', tipo(c.kind, c.personType)],
    ['Razón social / titular', c.legalName],
    ['Nombre comercial', c.tradeName],
    ['Documento', `${c.documentType} ${c.documentNumber}${c.verificationDigit ? `-${c.verificationDigit}` : ''}${dvOk ? '' : ' (DV no coincide)'}`],
    ['CIIU', c.ciiu],
    ['Responsabilidad tributaria', c.taxResponsibility ? TAX_RESPONSIBILITIES[c.taxResponsibility as keyof typeof TAX_RESPONSIBILITIES] ?? c.taxResponsibility : null],
    ['Matrícula mercantil', c.mercantileRegistry],
    ['Certificado de Cámara', c.chamberIssuedAt ? `${c.chamberIssuedAt.toISOString().slice(0, 10)} (${chamberAge} días)` : null],
    ['Representante legal', c.legalRepName ? `${c.legalRepName} · ${c.legalRepDocType ?? ''} ${c.legalRepDocNumber ?? ''}` : null],
    ['Correo / teléfono', `${c.email} · ${c.phone}`],
    ['Dirección', `${c.address}, ${c.city} (${c.department})`],
    ['Tienda', c.storePlatform ? `${STORE_PLATFORMS[c.storePlatform as keyof typeof STORE_PLATFORMS] ?? c.storePlatform}${c.website ? ` · ${c.website}` : ''}` : null],
    ['Administrador', `${c.adminName} · ${c.adminEmail}`],
    ['Espacio de datos', c.provisionedAt ? `${c.schemaName} (creado ${formatDateTime(c.provisionedAt)})` : `${c.schemaName} (se crea al aprobar)`],
    ['Páginas públicas', c.provisionedAt ? `/e/${c.slug}/catalogo` : null],
    ['Motivo del estado', c.statusReason],
  ]
  return (
    <section id="detalle" className="surface-card space-y-6 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-lg bg-primary/10 text-primary">
          {c.kind === 'EMPRESA' ? <Building2 className="h-5 w-5" /> : <ShoppingBag className="h-5 w-5" />}
        </span>
        <div className="flex-1">
          <h2 className="text-lg font-semibold">
            {c.code} · {c.tradeName || c.legalName}
          </h2>
          <p className="text-xs text-muted-foreground">Solicitud creada {formatDateTime(c.createdAt)}{c.reviewedByName ? ` · revisada por ${c.reviewedByName}` : ''}</p>
        </div>
        <Pill tone={ESTADOS[c.status]?.tone ?? 'muted'}>{ESTADOS[c.status]?.label ?? c.status}</Pill>
      </div>

      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {rows
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} className="flex flex-col">
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>

      <div>
        <h3 className="mb-2 text-sm font-semibold">Documentos</h3>
        <ul className="divide-y rounded-lg border">
          {reqs.map((r) => {
            const d = c.documents.find((x) => x.kind === r.kind)
            return (
              <li key={r.kind} className="flex flex-col gap-2 p-3 text-sm sm:flex-row sm:items-center">
                <div className="flex-1">
                  <p className="font-medium">
                    {DOCUMENT_KINDS[r.kind]} {r.required ? '' : <span className="text-xs font-normal text-muted-foreground">(opcional)</span>}
                  </p>
                  {d ? (
                    <a
                      href={`/api/plataforma/empresas/${c.id}/documentos/${d.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                    >
                      <FileText className="h-3.5 w-3.5" /> {d.fileName} · {(d.size / 1024).toFixed(0)} KB
                    </a>
                  ) : (
                    <p className="text-xs text-muted-foreground">{r.required ? 'Falta' : 'No adjuntó'}</p>
                  )}
                  {d?.note && <p className="text-xs text-muted-foreground">Nota: {d.note}</p>}
                </div>
                {d && (
                  <>
                    <Pill tone={d.status === 'VALIDO' ? 'turquoise' : d.status === 'RECHAZADO' ? 'red' : 'muted'}>
                      {d.status === 'VALIDO' ? 'Válido' : d.status === 'RECHAZADO' ? 'Rechazado' : 'Sin revisar'}
                    </Pill>
                    {['PENDIENTE', 'EN_CORRECCION'].includes(c.status) && <DocumentoAcciones empresaId={c.id} documentoId={d.id} />}
                  </>
                )}
              </li>
            )
          })}
        </ul>
      </div>

      <EmpresaAcciones
        empresa={{ id: c.id, code: c.code, status: c.status, modules: c.modules }}
        modules={MODULES.map((m) => ({ key: m.key, label: m.label, description: m.description, required: !!m.required }))}
      />

      <div>
        <h3 className="mb-2 text-sm font-semibold">Historial</h3>
        <ul className="space-y-1 text-xs text-muted-foreground">
          {c.events.map((e) => (
            <li key={e.id}>
              {formatDateTime(e.createdAt)} · {e.action.replace(/_/g, ' ').toLowerCase()}
              {e.userName ? ` · ${e.userName}` : ''}
              {(e.details as { motivo?: string } | null)?.motivo ? ` · ${(e.details as { motivo?: string }).motivo}` : ''}
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
