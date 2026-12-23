'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { BrandLogo } from '@/components/brand-logo'
import { cn } from '@/lib/utils'
import { AdminHeader } from './admin-header'
import { NavProgress } from './nav-progress'
import { navIcon, type ShellNavItem, type ShellNotification, type ShellUser } from './nav-icons'

const STORAGE_KEY = 'cs360.sidebar.collapsed'

function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`)
}

function NavList({
  nav,
  pathname,
  collapsed,
  onNavigate,
}: {
  nav: ShellNavItem[]
  pathname: string
  collapsed: boolean
  onNavigate?: () => void
}) {
  return (
    <ul className="space-y-0.5">
      {(nav ?? []).map((item) => {
        const Icon = navIcon(item.icon)
        const active = isActive(pathname, item.href)
        return (
          <li key={item.key}>
            <Link
              href={item.href}
              onClick={onNavigate}
              title={collapsed ? item.label : undefined}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'group relative flex items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-medium transition-colors duration-fast',
                collapsed && 'justify-center px-0',
                active
                  ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-sm'
                  : 'text-sidebar-muted hover:bg-sidebar-accent/60 hover:text-sidebar-foreground',
              )}
            >
              {active && <span className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r bg-orange" aria-hidden="true" />}
              <Icon className={cn('h-[18px] w-[18px] shrink-0', active ? 'text-white' : 'text-sidebar-muted group-hover:text-white')} />
              {collapsed ? <span className="sr-only">{item.label}</span> : <span className="truncate">{item.label}</span>}
              {!collapsed && item.status === 'estructura' && (
                <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-sidebar-muted/50" title="En construcción" />
              )}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

export function AdminShell({
  user,
  nav,
  notifications,
  unread,
  children,
}: {
  user: ShellUser
  nav: ShellNavItem[]
  notifications: ShellNotification[]
  unread: number
  children: React.ReactNode
}) {
  const pathname = usePathname() ?? ''
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)

  useEffect(() => {
    try {
      setCollapsed(window.localStorage.getItem(STORAGE_KEY) === '1')
    } catch {
      /* almacenamiento no disponible */
    }
  }, [])

  function toggleCollapsed() {
    setCollapsed((c) => {
      const next = !c
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0')
      } catch {
        /* almacenamiento no disponible */
      }
      return next
    })
  }

  return (
    <div className="min-h-screen bg-background">
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-40 hidden flex-col bg-sidebar text-sidebar-foreground shadow-elevated transition-[width] duration-normal lg:flex print:hidden',
          collapsed ? 'w-[72px]' : 'w-64',
        )}
        aria-label="Navegación principal"
      >
        <div className={cn('flex h-16 items-center border-b border-sidebar-border', collapsed ? 'justify-center px-2' : 'px-5')}>
          <Link href="/admin/dashboard" aria-label="Ir al dashboard">
            <BrandLogo compact={collapsed} />
          </Link>
        </div>
        <nav className="scrollbar-none flex-1 overflow-y-auto px-3 py-4">
          {!collapsed && <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-sidebar-muted/80">Módulos</p>}
          <NavList nav={nav} pathname={pathname} collapsed={collapsed} />
        </nav>
        <div className="border-t border-sidebar-border p-3">
          <button
            type="button"
            onClick={toggleCollapsed}
            className={cn(
              'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-[13px] font-medium text-sidebar-muted transition-colors hover:bg-sidebar-accent/60 hover:text-white',
              collapsed && 'justify-center px-0',
            )}
            aria-label={collapsed ? 'Expandir menú lateral' : 'Contraer menú lateral'}
            title={collapsed ? 'Expandir menú' : 'Contraer menú'}
          >
            {collapsed ? <PanelLeftOpen className="h-[18px] w-[18px]" /> : <PanelLeftClose className="h-[18px] w-[18px]" />}
            {!collapsed && <span>Contraer menú</span>}
          </button>
        </div>
      </aside>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-72 border-none bg-sidebar p-0 text-sidebar-foreground">
          <SheetTitle className="sr-only">Menú de navegación</SheetTitle>
          <SheetDescription className="sr-only">Módulos disponibles para su rol</SheetDescription>
          <div className="flex h-16 items-center border-b border-sidebar-border px-5">
            <BrandLogo />
          </div>
          <nav className="overflow-y-auto px-3 py-4" aria-label="Navegación móvil">
            <NavList nav={nav} pathname={pathname} collapsed={false} onNavigate={() => setMobileOpen(false)} />
          </nav>
        </SheetContent>
      </Sheet>

      <div className={cn('flex min-h-screen flex-col transition-[padding] duration-normal', collapsed ? 'lg:pl-[72px]' : 'lg:pl-64', 'print:pl-0')}>
        <div className="contents print:hidden">
        <AdminHeader
          user={user}
          nav={nav}
          pathname={pathname}
          notifications={notifications}
          unread={unread}
          onOpenMobile={() => setMobileOpen(true)}
        />
        <NavProgress />
        </div>
        <main className="flex-1">{children}</main>
        <footer className="print:hidden px-4 py-5 text-center text-xs text-muted-foreground sm:px-6 lg:px-8">
          Carsystem Repuestos S.A.S. © 2026 · CARSYSTEM 360°
        </footer>
      </div>
    </div>
  )
}
