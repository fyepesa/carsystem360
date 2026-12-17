'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Ban, CheckCircle2, Loader2, RotateCcw, Save, Undo2, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

type ModuleItem = { key: string; label: string; description: string; required: boolean }
type Accion = 'aprobar' | 'corregir' | 'rechazar' | 'suspender' | 'reactivar' | 'modulos'

async function enviar(empresaId: string, body: Record<string, unknown>): Promise<{ ok: boolean; message: string }> {
  try {
    const r = await fetch(`/api/plataforma/empresas/${empresaId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    return { ok: r.ok, message: j.message ?? j.error ?? (r.ok ? 'Listo.' : 'No fue posible completar la acción.') }
  } catch {
    return { ok: false, message: 'No hay conexión con el servidor.' }
  }
}

/** Módulos habilitados y decisiones sobre la solicitud o la empresa. */
export function EmpresaAcciones({
  empresa,
  modules,
}: {
  empresa: { id: string; code: string; status: string; modules: string[] }
  modules: ModuleItem[]
}) {
  const router = useRouter()
  const [sel, setSel] = useState<string[]>(empresa.modules)
  const [motivo, setMotivo] = useState('')
  const [busy, setBusy] = useState<Accion | null>(null)
  const pendiente = empresa.status === 'PENDIENTE'
  const abierta = pendiente || empresa.status === 'EN_CORRECCION'
  const editable = pendiente || empresa.status === 'APROBADA' || empresa.status === 'SUSPENDIDA'

  async function run(accion: Accion) {
    if (['corregir', 'rechazar', 'suspender'].includes(accion) && motivo.trim().length < 5) {
      toast.error('Escriba el motivo: el solicitante lo recibirá por correo.')
      return
    }
    if (accion === 'rechazar' && !window.confirm(`¿Rechazar ${empresa.code}? Se eliminarán sus documentos y no se puede deshacer.`)) return
    setBusy(accion)
    const r = await enviar(empresa.id, { accion, motivo: motivo.trim() || undefined, modulos: sel })
    setBusy(null)
    if (r.ok) {
      toast.success(r.message)
      setMotivo('')
      router.refresh()
    } else toast.error(r.message)
  }

  const toggle = (k: string) => setSel((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k]))
  const icon = (a: Accion, I: typeof Save) => (busy === a ? <Loader2 className="h-4 w-4 animate-spin" /> : <I className="h-4 w-4" />)

  return (
    <div className="space-y-5">
      <div>
        <h3 className="mb-1 text-sm font-semibold">Módulos habilitados</h3>
        <p className="mb-3 text-xs text-muted-foreground">
          Se cargaron los sugeridos para su tipo de registro. Un módulo apagado desaparece del menú de todos sus usuarios y sus API responden 403.
        </p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {modules.map((m) => (
            <label key={m.key} className={`flex items-start gap-2 rounded-lg border p-2.5 text-sm ${m.required ? 'opacity-70' : 'cursor-pointer hover:bg-muted/50'}`}>
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4"
                checked={m.required || sel.includes(m.key)}
                disabled={m.required || !editable}
                onChange={() => toggle(m.key)}
              />
              <span>
                <span className="font-medium">{m.label}</span>
                <span className="block text-xs text-muted-foreground">{m.required ? 'Obligatorio' : m.description}</span>
              </span>
            </label>
          ))}
        </div>
        {!pendiente && editable && (
          <Button variant="outline" size="sm" className="mt-3" disabled={!!busy} onClick={() => run('modulos')}>
            {icon('modulos', Save)} Guardar módulos
          </Button>
        )}
      </div>

      {(abierta || empresa.status === 'APROBADA' || empresa.status === 'SUSPENDIDA') && (
        <div className="space-y-3">
          <h3 className="text-sm font-semibold">Decisión</h3>
          <Textarea
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            maxLength={1000}
            placeholder={pendiente ? 'Motivo (obligatorio para pedir corrección o rechazar). Ej.: el certificado de Cámara tiene más de 30 días.' : 'Motivo (obligatorio para suspender).'}
          />
          <div className="flex flex-wrap gap-2">
            {pendiente && (
              <>
                <Button disabled={!!busy} onClick={() => run('aprobar')}>
                  {icon('aprobar', CheckCircle2)} Aprobar y crear su espacio
                </Button>
                <Button variant="outline" disabled={!!busy} onClick={() => run('corregir')}>
                  {icon('corregir', Undo2)} Pedir corrección
                </Button>
              </>
            )}
            {abierta && (
              <Button variant="destructive" disabled={!!busy} onClick={() => run('rechazar')}>
                {icon('rechazar', XCircle)} Rechazar
              </Button>
            )}
            {empresa.status === 'APROBADA' && (
              <Button variant="destructive" disabled={!!busy} onClick={() => run('suspender')}>
                {icon('suspender', Ban)} Suspender acceso
              </Button>
            )}
            {empresa.status === 'SUSPENDIDA' && (
              <Button disabled={!!busy} onClick={() => run('reactivar')}>
                {icon('reactivar', RotateCcw)} Reactivar
              </Button>
            )}
          </div>
          {empresa.status === 'EN_CORRECCION' && <p className="text-xs text-muted-foreground">Esperando que el solicitante suba los documentos corregidos.</p>}
        </div>
      )}
    </div>
  )
}

/** Marca un documento como válido o rechazado (queda en el historial). */
export function DocumentoAcciones({ empresaId, documentoId }: { empresaId: string; documentoId: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  async function marcar(estado: 'VALIDO' | 'RECHAZADO') {
    let nota: string | undefined
    if (estado === 'RECHAZADO') {
      nota = window.prompt('¿Por qué se rechaza el documento? (lo verá el solicitante al corregir)') ?? undefined
      if (!nota) return
    }
    setBusy(true)
    const r = await enviar(empresaId, { accion: 'documento', documentoId, documentoEstado: estado, motivo: nota })
    setBusy(false)
    if (r.ok) router.refresh()
    else toast.error(r.message)
  }
  return (
    <div className="flex gap-1">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => marcar('VALIDO')}>
        Válido
      </Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => marcar('RECHAZADO')}>
        Rechazar
      </Button>
    </div>
  )
}
