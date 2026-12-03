'use client'

// Matriz editable de permisos por rol (Usuarios y Roles → Roles definidos). Solo la ve editable el Administrador;
// la API vuelve a validar todo en el servidor.
import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { RotateCcw, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'

export interface RoleRow {
  code: string
  name: string
  description: string
  permisos: string[]
  predeterminados: string[]
  personalizado: boolean
}
export interface PermGroup { module: string; items: { code: string; description: string }[] }

export function RolePermissionsEditor({ roles, groups }: { roles: RoleRow[]; groups: PermGroup[] }) {
  const router = useRouter()
  const [active, setActive] = useState(roles[0]?.code ?? '')
  const role = roles.find((r) => r.code === active) ?? roles[0]
  const [draft, setDraft] = useState<Record<string, string[]>>(() => Object.fromEntries(roles.map((r) => [r.code, r.permisos])))
  const [saving, setSaving] = useState(false)

  const current = useMemo(() => new Set(draft[role?.code ?? ''] ?? []), [draft, role])
  const original = useMemo(() => new Set(role?.permisos ?? []), [role])
  const dirty = role ? current.size !== original.size || [...current].some((p) => !original.has(p)) : false

  if (!role) return null

  function toggle(code: string) {
    if (code === 'dashboard.view') return
    setDraft((d) => {
      const set = new Set(d[role.code] ?? [])
      if (set.has(code)) set.delete(code)
      else set.add(code)
      return { ...d, [role.code]: [...set] }
    })
  }

  async function send(payload: object) {
    setSaving(true)
    try {
      const res = await fetch(`/api/usuarios/roles/${role.code}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error ?? 'No se pudieron guardar los permisos.')
        return
      }
      if (Array.isArray(data.permisos)) setDraft((d) => ({ ...d, [role.code]: data.permisos }))
      toast.success(data.message ?? 'Permisos guardados.')
      router.refresh()
    } catch {
      toast.error('Sin conexión con el servidor. Intente de nuevo.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="surface-card p-5">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Rol a editar">
        {roles.map((r) => (
          <button
            key={r.code}
            type="button"
            role="tab"
            aria-selected={r.code === role.code}
            onClick={() => setActive(r.code)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
              r.code === role.code ? 'border-electric bg-electric/10 text-electric' : 'border-border text-muted-foreground hover:text-foreground'
            }`}
          >
            {r.name}
            {r.personalizado && <span className="ml-1 text-[10px] uppercase">· personalizado</span>}
          </button>
        ))}
      </div>

      <div className="mt-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">{role.name}</p>
          <p className="text-xs text-muted-foreground">{role.description}</p>
          <p className="mt-1 text-xs">
            <span className="font-semibold text-electric">{current.size}</span> permisos marcados
            {dirty && <span className="ml-2 text-amber-600">· cambios sin guardar</span>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={saving || !role.personalizado} onClick={() => send({ restablecer: true })}>
            <RotateCcw className="mr-1 h-4 w-4" /> Restablecer predeterminados
          </Button>
          <Button size="sm" disabled={saving || !dirty} onClick={() => send({ permisos: [...current] })}>
            <Save className="mr-1 h-4 w-4" /> {saving ? 'Guardando…' : 'Guardar permisos'}
          </Button>
        </div>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {groups.map((g) => (
          <fieldset key={g.module} className="rounded-lg border border-border p-3">
            <legend className="px-1 text-xs font-semibold text-muted-foreground">{g.module}</legend>
            <ul className="space-y-1.5">
              {g.items.map((p) => {
                const locked = p.code === 'dashboard.view'
                const isDefault = role.predeterminados.includes(p.code)
                return (
                  <li key={p.code}>
                    <label className={`flex items-start gap-2 text-xs ${locked ? 'opacity-70' : 'cursor-pointer'}`}>
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 accent-electric"
                        checked={current.has(p.code)}
                        disabled={locked || saving}
                        onChange={() => toggle(p.code)}
                      />
                      <span>
                        {p.description}
                        {locked && <span className="text-muted-foreground"> (obligatorio)</span>}
                        {!locked && current.has(p.code) !== isDefault && (
                          <span className="text-amber-600"> · {isDefault ? 'quitado' : 'agregado'}</span>
                        )}
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </fieldset>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Los cambios se aplican en el servidor desde la siguiente página que abran los usuarios de ese rol y quedan en la auditoría.
        El rol Administrador y el rol Cliente tienen permisos fijos para que nadie pierda el acceso a esta pantalla.
      </p>
    </div>
  )
}
