import {
  AlertCircle,
  BarChart3,
  Bot,
  Building,
  Calculator,
  Circle,
  FileText,
  Inbox,
  LayoutDashboard,
  Megaphone,
  MessageSquare,
  Package,
  Settings,
  Shield,
  ShoppingCart,
  Truck,
  Users,
  Warehouse,
  type LucideIcon,
} from 'lucide-react'

const ICONS: Record<string, LucideIcon> = {
  LayoutDashboard,
  Users,
  Package,
  Warehouse,
  FileText,
  ShoppingCart,
  Truck,
  MessageSquare,
  Inbox,
  Megaphone,
  AlertCircle,
  Building,
  Calculator,
  BarChart3,
  Bot,
  Shield,
  Settings,
}

export function navIcon(name?: string | null): LucideIcon {
  return ICONS?.[name ?? ''] ?? Circle
}

export interface ShellNavItem {
  key: string
  label: string
  href: string
  icon: string
  status: 'funcional' | 'estructura'
}

export interface ShellNotification {
  id: string
  title: string
  message: string
  link: string | null
  createdAt: string
  read: boolean
}

export interface ShellUser {
  name: string
  email: string
  role: string
  roleName: string
}
