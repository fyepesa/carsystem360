'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { signOut } from 'next-auth/react'
import { Bell, CheckCheck, ChevronRight, Home, KeyRound, LayoutDashboard, LogOut, Menu, Search } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { ChangePasswordDialog } from '@/components/change-password-dialog'
import { ThemeToggle } from '@/components/theme-toggle'
import { NAV_SECTIONS } from '@/lib/rbac'
import { formatDateTime, initials } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { ShellNavItem, ShellNotification, ShellUser } from './nav-icons'

const EXTRA_LABELS: Record<string, string> = { buscar: 'Búsqueda', alistamiento: 'Lista de alistamiento' }

function buildCrumbs(pathname: string): { label: string; href: string }[] {
  const crumbs: { label: string; href: string }[] = [{ label: 'Inicio', href: '/admin/dashboard' }]
  const section = NAV_SECTIONS.find((s) => pathname === s.href || pathname.startsWith(`${s.href}/`))
  if (section) {
    if (section.href !== '/admin/dashboard') crumbs.push({ label: section.label, href: section.href })
    else crumbs.push({ label: 'Dashboard', href: section.href })
    const rest = pathname.slice(section.href.length).split('/').filter(Boolean)
    let acc = section.href
    for (const seg of rest) {
      acc += `/${seg}`
      // Un identificador interno (ficha de un registro) no le dice nada a la persona.
      crumbs.push({ label: EXTRA_LABELS?.[seg] ?? (/^c[a-z0-9]{20,}$/.test(seg) ? 'Ficha' : decodeURIComponent(seg)), href: acc })
    }
    return crumbs
  }
  const segs = pathname.replace(/^\/admin\/?/, '').split('/').filter(Boolean)
  let acc = '/admin'
  for (const seg of segs) {
    acc += `/${seg}`
    crumbs.push({ label: EXTRA_LABELS?.[seg] ?? decodeURIComponent(seg), href: acc })
  }
  return crumbs
}

export function AdminHeader({
  user,
  pathname,
  notifications,
  unread,
  onOpenMobile,
}: {
  user: ShellUser
  nav: ShellNavItem[]
  pathname: string
  notifications: ShellNotification[]
  unread: number
  onOpenMobile: () => void
}) {
  const router = useRouter()
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<ShellNotification[]>(notifications ?? [])
  const [unreadCount, setUnreadCount] = useState<number>(unread ?? 0)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const crumbs = buildCrumbs(pathname)

  useEffect(() => {
    setItems(notifications ?? [])
    setUnreadCount(unread ?? 0)
  }, [notifications, unread])

  async function markRead(body: { ids?: string[]; all?: boolean }) {
    try {
      const res = await fetch('/api/notifications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json().catch(() => ({}))) as { unread?: number }
      setUnreadCount(data?.unread ?? 0)
      setItems((list) => (list ?? []).map((n) => (body?.all || body?.ids?.includes(n.id) ? { ...n, read: true } : n)))
    } catch (e) {
      console.error('No se pudo actualizar la notificación', e)
    }
  }

  function onSearch(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const q = query.trim()
    if (q.length < 2) return
    router.push(`/admin/buscar?q=${encodeURIComponent(q)}`)
  }

  return (
    <header className="sticky top-0 z-30 bg-background/85 shadow-[0_1px_0_0_hsl(var(--border))] backdrop-blur-md">
      <div className="flex h-16 items-center gap-3 px-4 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={onOpenMobile}
          className="grid h-10 w-10 place-items-center rounded-lg text-foreground hover:bg-muted lg:hidden"
          aria-label="Abrir menú"
        >
          <Menu className="h-5 w-5" />
        </button>

        <form onSubmit={onSearch} className="relative max-w-md flex-1" role="search">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar clientes, productos, cotizaciones…"
            aria-label="Búsqueda global"
            className="h-10 w-full rounded-lg bg-muted/70 pl-10 pr-3 text-sm text-foreground outline-none ring-ring transition placeholder:text-muted-foreground focus:bg-background focus:ring-2"
          />
        </form>

        <div className="ml-auto flex items-center gap-1">
          <ThemeToggle />

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="relative grid h-10 w-10 place-items-center rounded-lg text-foreground hover:bg-muted"
                aria-label={`Notificaciones${unreadCount > 0 ? `: ${unreadCount} sin leer` : ''}`}
              >
                <Bell className="h-[18px] w-[18px]" />
                {unreadCount > 0 && (
                  <span className="absolute right-1.5 top-1.5 grid min-h-[18px] min-w-[18px] place-items-center rounded-full bg-orange px-1 text-[10px] font-bold leading-none text-white ring-2 ring-background">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-80 p-0">
              <div className="flex items-center justify-between px-3 py-2.5">
                <span className="text-sm font-semibold">Notificaciones</span>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={() => markRead({ all: true })}
                    className="inline-flex items-center gap-1 text-xs font-medium text-electric hover:underline"
                  >
                    <CheckCheck className="h-3.5 w-3.5" /> Marcar todas como leídas
                  </button>
                )}
              </div>
              <DropdownMenuSeparator className="my-0" />
              <div className="max-h-80 overflow-y-auto py-1">
                {(items?.length ?? 0) === 0 && <p className="px-3 py-6 text-center text-sm text-muted-foreground">No tiene notificaciones.</p>}
                {(items ?? []).map((n) => (
                  <DropdownMenuItem
                    key={n.id}
                    className="flex cursor-pointer flex-col items-start gap-0.5 rounded-none px-3 py-2.5"
                    onSelect={() => {
                      if (!n.read) markRead({ ids: [n.id] })
                      if (n.link) router.push(n.link)
                    }}
                  >
                    <span className="flex w-full items-center gap-2">
                      {!n.read && <span className="h-2 w-2 shrink-0 rounded-full bg-orange" aria-label="Sin leer" />}
                      <span className={cn('truncate text-[13px]', n.read ? 'font-normal' : 'font-semibold')}>{n.title}</span>
                    </span>
                    <span className="line-clamp-2 text-xs opacity-80">{n.message}</span>
                    <span className="text-[10px] opacity-60">{formatDateTime(n.createdAt)}</span>
                  </DropdownMenuItem>
                ))}
              </div>
            </DropdownMenuContent>
          </DropdownMenu>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className="ml-1 flex items-center gap-2.5 rounded-lg p-1 pr-2 hover:bg-muted" aria-label="Menú de perfil">
                <span className="grid h-8 w-8 place-items-center rounded-full bg-navy text-sm font-bold text-white dark:bg-electric">
                  {initials(user?.name)}
                </span>
                <span className="hidden text-left leading-tight md:block">
                  <span className="block max-w-[160px] truncate text-[13px] font-semibold text-foreground">{user?.name}</span>
                  <span className="block text-[11px] text-muted-foreground">{user?.roleName}</span>
                </span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuLabel className="font-normal">
                <span className="block truncate text-sm font-semibold">{user?.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{user?.email}</span>
                <span className="mt-1.5 inline-block rounded-full bg-secondary px-2 py-0.5 text-[10px] font-semibold text-secondary-foreground">
                  {user?.roleName}
                </span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => router.push('/admin/dashboard')} className="cursor-pointer">
                <LayoutDashboard className="mr-2 h-4 w-4" /> Ir al dashboard
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setPasswordOpen(true)} className="cursor-pointer">
                <KeyRound className="mr-2 h-4 w-4" /> Cambiar mi contraseña
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => signOut({ redirectTo: '/login?motivo=salida' })}
                className="cursor-pointer text-destructive focus:bg-destructive focus:text-white"
              >
                <LogOut className="mr-2 h-4 w-4" /> Cerrar sesión
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <ChangePasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} />

      <nav aria-label="Migas de pan" className="px-4 pb-2.5 sm:px-6 lg:px-8">
        <ol className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          {crumbs.map((c, i) => {
            const last = i === crumbs.length - 1
            return (
              <li key={c.href + i} className="flex items-center gap-1">
                {i > 0 && <ChevronRight className="h-3 w-3 opacity-60" aria-hidden="true" />}
                {last ? (
                  <span className="font-medium text-foreground" aria-current="page">
                    {c.label}
                  </span>
                ) : (
                  <Link href={c.href} className="inline-flex items-center gap-1 hover:text-foreground">
                    {i === 0 && <Home className="h-3 w-3" />}
                    {c.label}
                  </Link>
                )}
              </li>
            )
          })}
        </ol>
      </nav>
    </header>
  )
}
