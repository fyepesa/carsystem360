'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { AlertTriangle, Building2, CheckCircle2, FileUp, Loader2, ShoppingBag, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  MAX_FILE_BYTES,
  PERSON_DOC_TYPES,
  STORE_PLATFORMS,
  TAX_RESPONSIBILITIES,
  nitCheckDigit,
  type CompanyKindCode,
  type PersonTypeCode,
} from '@/lib/plataforma/registro-rules'

type Doc = { kind: string; label: string; required: boolean; hint: string; subido?: { fileName: string; status: string; note: string | null } | null }
type Paso = 'tipo' | 'datos' | 'documentos' | 'listo'

const fieldClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm'
const DEPARTAMENTOS = [
  'Amazonas', 'Antioquia', 'Arauca', 'Atlántico', 'Bogotá D.C.', 'Bolívar', 'Boyacá', 'Caldas', 'Caquetá', 'Casanare', 'Cauca', 'Cesar', 'Chocó',
  'Córdoba', 'Cundinamarca', 'Guainía', 'Guaviare', 'Huila', 'La Guajira', 'Magdalena', 'Meta', 'Nariño', 'Norte de Santander', 'Putumayo',
  'Quindío', 'Risaralda', 'San Andrés y Providencia', 'Santander', 'Sucre', 'Tolima', 'Valle del Cauca', 'Vaupés', 'Vichada',
]

const INITIAL = {
  legalName: '', tradeName: '', documentType: 'NIT', documentNumber: '', verificationDigit: '', ciiu: '', taxResponsibility: '',
  mercantileRegistry: '', chamberIssuedAt: '', legalRepName: '', legalRepDocType: 'CC', legalRepDocNumber: '',
  email: '', phone: '', address: '', city: '', department: '', website: '', storePlatform: '',
  adminName: '', adminEmail: '', adminPassword: '', adminPassword2: '',
}

export function CompanyRegisterForm() {
  const params = useSearchParams()
  const [paso, setPaso] = useState<Paso>('tipo')
  const [kind, setKind] = useState<CompanyKindCode | ''>('')
  const [person, setPerson] = useState<PersonTypeCode | ''>('')
  const [v, setV] = useState(INITIAL)
  const [terms, setTerms] = useState(false)
  const [privacy, setPrivacy] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [solicitud, setSolicitud] = useState<{ id: string; code: string; clave: string; motivo?: string | null } | null>(null)
  const [docs, setDocs] = useState<Doc[]>([])
  const [uploading, setUploading] = useState<string | null>(null)
  const [done, setDone] = useState('')

  // Enlace de corrección enviado por correo: /registro-empresa?solicitud=…&clave=…
  useEffect(() => {
    const id = params.get('solicitud')
    const clave = params.get('clave')
    if (!id || !clave) return
    fetch(`/api/publico/registro-empresa/${encodeURIComponent(id)}?clave=${encodeURIComponent(clave)}`)
      .then(async (r) => ({ ok: r.ok, j: await r.json() }))
      .then(({ ok, j }) => {
        if (!ok) return setError(j.error ?? 'No fue posible abrir la solicitud.')
        setSolicitud({ id, code: j.code, clave, motivo: j.motivo })
        setDocs(j.documentos)
        setPaso('documentos')
      })
      .catch(() => setError('No fue posible abrir la solicitud.'))
  }, [params])

  const set = (k: keyof typeof INITIAL) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV((p) => ({ ...p, [k]: e.target.value }))
  const juridica = person === 'JURIDICA'
  const needsChamber = !(kind === 'COMERCIO_ELECTRONICO' && person === 'NATURAL')
  const isNit = v.documentType === 'NIT'
  const dvHint = isNit && /^\d{6,10}$/.test(v.documentNumber) ? nitCheckDigit(v.documentNumber) : null

  function elegirTipo(k: CompanyKindCode, p: PersonTypeCode) {
    setKind(k)
    setPerson(p)
    setV((x) => ({ ...x, documentType: p === 'JURIDICA' ? 'NIT' : x.documentType === 'NIT' ? 'CC' : x.documentType }))
    setError('')
    setPaso('datos')
  }

  async function enviarDatos(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    if (v.adminPassword !== v.adminPassword2) return setError('Las contraseñas no coinciden.')
    if (!terms || !privacy) return setError('Debe aceptar las condiciones y autorizar el tratamiento de datos.')
    setLoading(true)
    try {
      const { adminPassword2: _omit, ...rest } = v
      void _omit
      const payload: Record<string, unknown> = { ...rest, kind, personType: person, acceptTerms: terms, acceptPrivacy: privacy }
      for (const k of Object.keys(payload)) if (payload[k] === '') delete payload[k]
      if (!isNit) delete payload.verificationDigit
      if (!juridica) {
        delete payload.legalRepName
        delete payload.legalRepDocType
        delete payload.legalRepDocNumber
      }
      const r = await fetch('/api/publico/registro-empresa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const j = await r.json()
      if (!r.ok) return setError(j.error ?? 'No fue posible registrar la solicitud.')
      setSolicitud({ id: j.id, code: j.code, clave: j.clave })
      setDocs(j.documentos)
      setPaso('documentos')
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch {
      setError('No hay conexión con el servidor. Intente de nuevo.')
    } finally {
      setLoading(false)
    }
  }

  async function subir(kindDoc: string, file: File | undefined) {
    if (!file || !solicitud) return
    setError('')
    if (file.size > MAX_FILE_BYTES) return setError(`«${file.name}» supera 4 MB. Comprímalo o escanéelo en menor resolución.`)
    setUploading(kindDoc)
    try {
      const fd = new FormData()
      fd.set('clave', solicitud.clave)
      fd.set('tipo', kindDoc)
      fd.set('archivo', file)
      const r = await fetch(`/api/publico/registro-empresa/${solicitud.id}/documentos`, { method: 'POST', body: fd })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) return setError(j.error ?? 'No fue posible subir el archivo.')
      setDocs((d) => d.map((x) => (x.kind === kindDoc ? { ...x, subido: { fileName: file.name, status: 'PENDIENTE', note: null } } : x)))
    } catch {
      setError('No hay conexión con el servidor. Intente de nuevo.')
    } finally {
      setUploading(null)
    }
  }

  async function radicar() {
    if (!solicitud) return
    setError('')
    setLoading(true)
    try {
      const r = await fetch(`/api/publico/registro-empresa/${solicitud.id}/radicar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clave: solicitud.clave }) })
      const j = await r.json()
      if (!r.ok) return setError(j.error ?? 'No fue posible radicar la solicitud.')
      setDone(j.message)
      setPaso('listo')
    } catch {
      setError('No hay conexión con el servidor. Intente de nuevo.')
    } finally {
      setLoading(false)
    }
  }

  const faltan = docs.filter((d) => d.required && !d.subido)

  return (
    <div className="space-y-6">
      <ol className="flex flex-wrap gap-2 text-xs font-medium" aria-label="Pasos del registro">
        {[
          ['tipo', '1. Tipo de registro'],
          ['datos', '2. Datos'],
          ['documentos', '3. Documentos'],
          ['listo', '4. En revisión'],
        ].map(([id, label]) => (
          <li key={id} className={`rounded-full px-3 py-1 ${paso === id ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'}`}>
            {label}
          </li>
        ))}
      </ol>

      {error && (
        <div className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3.5 py-3 text-sm text-destructive" role="alert">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {paso === 'tipo' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <TipoCard
            icon={Building2}
            title="Empresa"
            text="ERP completo: clientes, cotizaciones, inventario, pedidos, compras, contabilidad y facturación electrónica."
            docs="Pide RUT, certificado de Cámara de Comercio (máx. 30 días) y cédula del representante."
            actions={[
              { label: 'Persona jurídica (S.A.S., Ltda.…)', onClick: () => elegirTipo('EMPRESA', 'JURIDICA') },
              { label: 'Persona natural comerciante', onClick: () => elegirTipo('EMPRESA', 'NATURAL') },
            ]}
          />
          <TipoCard
            icon={ShoppingBag}
            title="Comercio electrónico"
            text="Tienda en línea: catálogo, inventario, pedidos de Shopify o WooCommerce, despachos, atención y marketing."
            docs="Persona natural: solo el RUT. Persona jurídica: RUT, Cámara de Comercio y cédula del representante."
            actions={[
              { label: 'Persona natural', onClick: () => elegirTipo('COMERCIO_ELECTRONICO', 'NATURAL') },
              { label: 'Persona jurídica', onClick: () => elegirTipo('COMERCIO_ELECTRONICO', 'JURIDICA') },
            ]}
          />
        </div>
      )}

      {paso === 'datos' && (
        <form onSubmit={enviarDatos} className="space-y-6" noValidate>
          <p className="text-sm text-muted-foreground">
            {kind === 'EMPRESA' ? 'Empresa' : 'Comercio electrónico'} · persona {juridica ? 'jurídica' : 'natural'}.{' '}
            <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={() => setPaso('tipo')}>
              Cambiar
            </button>
          </p>

          <Seccion titulo={juridica ? 'Datos de la empresa (como aparecen en el RUT)' : 'Datos del titular (como aparecen en el RUT)'}>
            <Campo label={juridica ? 'Razón social' : 'Nombres y apellidos'} full>
              <Input value={v.legalName} onChange={set('legalName')} required maxLength={160} />
            </Campo>
            <Campo label={kind === 'COMERCIO_ELECTRONICO' ? 'Nombre de la tienda' : 'Nombre comercial'} hint="Opcional. Es el que verán sus usuarios.">
              <Input value={v.tradeName} onChange={set('tradeName')} maxLength={120} />
            </Campo>
            <Campo label="Tipo de documento">
              <select className={fieldClass} value={v.documentType} onChange={set('documentType')} disabled={juridica}>
                <option value="NIT">NIT</option>
                {!juridica && Object.entries(PERSON_DOC_TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </Campo>
            <Campo label="Número de documento" hint={isNit ? 'Sin puntos ni dígito de verificación.' : 'Sin puntos.'}>
              <Input value={v.documentNumber} onChange={set('documentNumber')} inputMode="numeric" required maxLength={15} />
            </Campo>
            {isNit && (
              <Campo label="Dígito de verificación" hint={dvHint ? `Según el NIT debería ser ${dvHint}.` : 'Casilla 6 del RUT.'}>
                <Input value={v.verificationDigit} onChange={set('verificationDigit')} inputMode="numeric" maxLength={1} required />
              </Campo>
            )}
            <Campo label="Actividad económica (CIIU)" hint="4 dígitos, casilla 46 del RUT.">
              <Input value={v.ciiu} onChange={set('ciiu')} inputMode="numeric" maxLength={4} required />
            </Campo>
            <Campo label="Responsabilidad tributaria">
              <select className={fieldClass} value={v.taxResponsibility} onChange={set('taxResponsibility')} required>
                <option value="">Seleccione…</option>
                {Object.entries(TAX_RESPONSIBILITIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </Campo>
            {needsChamber && (
              <>
                <Campo label="Matrícula mercantil">
                  <Input value={v.mercantileRegistry} onChange={set('mercantileRegistry')} maxLength={30} required />
                </Campo>
                <Campo label="Fecha de expedición del certificado de Cámara" hint="Máximo 30 días de expedido.">
                  <Input type="date" value={v.chamberIssuedAt} onChange={set('chamberIssuedAt')} required />
                </Campo>
              </>
            )}
          </Seccion>

          {juridica && (
            <Seccion titulo="Representante legal">
              <Campo label="Nombre completo" full>
                <Input value={v.legalRepName} onChange={set('legalRepName')} maxLength={120} required />
              </Campo>
              <Campo label="Tipo de documento">
                <select className={fieldClass} value={v.legalRepDocType} onChange={set('legalRepDocType')}>
                  {Object.entries(PERSON_DOC_TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </Campo>
              <Campo label="Número de documento">
                <Input value={v.legalRepDocNumber} onChange={set('legalRepDocNumber')} maxLength={15} required />
              </Campo>
            </Seccion>
          )}

          <Seccion titulo="Contacto y ubicación">
            <Campo label="Correo de la empresa">
              <Input type="email" value={v.email} onChange={set('email')} required maxLength={160} />
            </Campo>
            <Campo label="Teléfono / WhatsApp">
              <Input type="tel" value={v.phone} onChange={set('phone')} required maxLength={20} />
            </Campo>
            <Campo label="Dirección" full>
              <Input value={v.address} onChange={set('address')} required maxLength={160} />
            </Campo>
            <Campo label="Departamento">
              <select className={fieldClass} value={v.department} onChange={set('department')} required>
                <option value="">Seleccione…</option>
                {DEPARTAMENTOS.map((d) => <option key={d}>{d}</option>)}
              </select>
            </Campo>
            <Campo label="Ciudad o municipio">
              <Input value={v.city} onChange={set('city')} required maxLength={80} />
            </Campo>
            {kind === 'COMERCIO_ELECTRONICO' && (
              <>
                <Campo label="Plataforma de su tienda">
                  <select className={fieldClass} value={v.storePlatform} onChange={set('storePlatform')} required>
                    <option value="">Seleccione…</option>
                    {Object.entries(STORE_PLATFORMS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </Campo>
                <Campo label="Dirección de la tienda" hint="Opcional. Ej. https://mitienda.com">
                  <Input value={v.website} onChange={set('website')} maxLength={200} placeholder="https://" />
                </Campo>
              </>
            )}
          </Seccion>

          <Seccion titulo="Usuario administrador (con él ingresará cuando se apruebe)">
            <Campo label="Nombre completo">
              <Input value={v.adminName} onChange={set('adminName')} required maxLength={120} autoComplete="name" />
            </Campo>
            <Campo label="Correo de ingreso" hint="Debe ser único en la plataforma.">
              <Input type="email" value={v.adminEmail} onChange={set('adminEmail')} required maxLength={160} autoComplete="email" />
            </Campo>
            <Campo label="Contraseña" hint="Mínimo 10 caracteres.">
              <Input type="password" value={v.adminPassword} onChange={set('adminPassword')} required minLength={10} autoComplete="new-password" />
            </Campo>
            <Campo label="Confirmar contraseña">
              <Input type="password" value={v.adminPassword2} onChange={set('adminPassword2')} required autoComplete="new-password" />
            </Campo>
          </Seccion>

          <div className="space-y-3 text-sm">
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1 h-4 w-4" checked={terms} onChange={(e) => setTerms(e.target.checked)} />
              <span>Declaro que la información y los documentos son verídicos y acepto que el administrador de la plataforma los verifique antes de aprobar el acceso.</span>
            </label>
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-1 h-4 w-4" checked={privacy} onChange={(e) => setPrivacy(e.target.checked)} />
              <span>
                Autorizo el tratamiento de mis datos personales y los de mi empresa para verificar y administrar el registro, conforme a la{' '}
                <Link href="/privacidad" target="_blank" className="text-primary underline-offset-2 hover:underline">política de tratamiento de datos</Link> (Ley 1581 de 2012).
              </span>
            </label>
          </div>

          <Button type="submit" disabled={loading} className="w-full sm:w-auto">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />} Continuar a los documentos
          </Button>
        </form>
      )}

      {paso === 'documentos' && solicitud && (
        <div className="space-y-5">
          <div className="rounded-lg bg-muted/60 p-4 text-sm">
            <p>
              Solicitud <span className="font-mono font-semibold">{solicitud.code}</span>. Suba cada documento en PDF, JPG o PNG (máximo 4 MB por archivo).
            </p>
            {solicitud.motivo && <p className="mt-2 text-amber-700 dark:text-amber-400">Corrección pedida: {solicitud.motivo}</p>}
          </div>
          <ul className="space-y-3">
            {docs.map((d) => (
              <li key={d.kind} className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center">
                <div className="flex-1">
                  <p className="text-sm font-semibold">
                    {d.label} {d.required ? <span className="text-destructive">*</span> : <span className="text-xs font-normal text-muted-foreground">(opcional)</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">{d.hint}</p>
                  {d.subido && (
                    <p className="mt-1 flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" /> {d.subido.fileName}
                      {d.subido.status === 'RECHAZADO' && <span className="text-destructive"> · rechazado{d.subido.note ? `: ${d.subido.note}` : ''}. Súbalo de nuevo.</span>}
                    </p>
                  )}
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border bg-background px-3 py-2 text-sm font-medium hover:bg-muted">
                  {uploading === d.kind ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                  {d.subido ? 'Reemplazar' : 'Subir archivo'}
                  <input
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    className="sr-only"
                    disabled={!!uploading}
                    onChange={(e) => {
                      void subir(d.kind, e.target.files?.[0])
                      e.target.value = ''
                    }}
                  />
                </label>
              </li>
            ))}
          </ul>
          <Button onClick={radicar} disabled={loading || !!uploading || faltan.length > 0} className="w-full sm:w-auto">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Radicar solicitud
          </Button>
          {faltan.length > 0 && <p className="text-xs text-muted-foreground">Faltan: {faltan.map((d) => d.label).join(', ')}.</p>}
        </div>
      )}

      {paso === 'listo' && (
        <div className="space-y-3 text-center">
          <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
          <h2 className="text-xl font-semibold">Solicitud en revisión</h2>
          <p className="text-sm text-muted-foreground">{done}</p>
          <p className="text-sm text-muted-foreground">Mientras tanto no es posible ingresar. Si intenta iniciar sesión, verá que su empresa está en revisión.</p>
          <Link href="/login" className="inline-block text-sm font-semibold text-primary hover:underline">Ir al inicio de sesión</Link>
        </div>
      )}
    </div>
  )
}

function TipoCard({
  icon: Icon,
  title,
  text,
  docs,
  actions,
}: {
  icon: typeof Building2
  title: string
  text: string
  docs: string
  actions: { label: string; onClick: () => void }[]
}) {
  return (
    <div className="flex flex-col rounded-xl border p-5">
      <span className="grid h-10 w-10 place-items-center rounded-lg bg-primary/10 text-primary">
        <Icon className="h-5 w-5" />
      </span>
      <h2 className="mt-3 text-lg font-semibold">{title}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{text}</p>
      <p className="mt-2 text-xs text-muted-foreground">{docs}</p>
      <div className="mt-4 flex flex-col gap-2">
        {actions.map((a) => (
          <Button key={a.label} variant="outline" onClick={a.onClick} className="justify-start">
            {a.label}
          </Button>
        ))}
      </div>
    </div>
  )
}

function Seccion({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-3">
      <legend className="mb-1 text-sm font-semibold">{titulo}</legend>
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  )
}

function Campo({ label, hint, full, children }: { label: string; hint?: string; full?: boolean; children: React.ReactNode }) {
  return (
    <div className={`space-y-1 ${full ? 'sm:col-span-2' : ''}`}>
      {/* La etiqueta envuelve el control: queda asociada sin necesidad de ids. */}
      <label className="block space-y-1">
        <span className="text-sm font-medium leading-none">{label}</span>
        {children}
      </label>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}
