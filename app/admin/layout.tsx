import { requireStaff } from '@/lib/authz'
import { navForRole, roleName } from '@/lib/rbac'
import { prisma } from '@/lib/db'
import { AdminShell } from '@/components/admin/admin-shell'
import type { ShellNavItem, ShellNotification } from '@/components/admin/nav-icons'

export const dynamic = 'force-dynamic'

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireStaff()

  const nav: ShellNavItem[] = navForRole(user.role).map((s) => ({
    key: s.key,
    label: s.label,
    href: s.href,
    icon: s.icon,
    status: s.status,
  }))

  let notifications: ShellNotification[] = []
  let unread = 0
  try {
    const [rows, count] = await Promise.all([
      prisma.notification.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: { id: true, title: true, message: true, link: true, createdAt: true, readAt: true },
      }),
      prisma.notification.count({ where: { userId: user.id, readAt: null } }),
    ])
    notifications = (rows ?? []).map((n) => ({
      id: n.id,
      title: n.title,
      message: n.message ?? '',
      link: n.link ?? null,
      createdAt: n.createdAt.toISOString(),
      read: !!n.readAt,
    }))
    unread = count ?? 0
  } catch (e) {
    console.error('No se pudieron cargar las notificaciones', e)
  }

  return (
    <AdminShell
      user={{ name: user.name, email: user.email, role: user.role, roleName: roleName(user.role) }}
      nav={nav}
      notifications={notifications}
      unread={unread}
    >
      {children}
    </AdminShell>
  )
}
