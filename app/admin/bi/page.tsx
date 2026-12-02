import type { Metadata } from 'next'
import { requireStaff } from '@/lib/authz'
import { BiView } from './bi-view'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Inteligencia de negocios' }

export default async function BiPage() {
  await requireStaff('bi.view', '/admin/bi')
  return <BiView />
}
