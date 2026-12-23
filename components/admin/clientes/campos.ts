import type { ActionField } from '@/components/admin/action-dialog'
import { PRIORITIES } from '@/lib/catalogs'

type Option = { value: string; label: string }

/** Campos para programar un seguimiento. `users` solo se pasa a quien puede asignarlo a otra persona. */
export function followUpFields({ users, assignee, customers, title }: { users?: Option[]; assignee?: string; customers?: Option[]; title?: string }): ActionField[] {
  return [
    ...(customers ? [{ name: 'customerId', label: 'Cliente', type: 'select' as const, required: true, full: true, options: customers }] : []),
    { name: 'title', label: 'Qué hay que hacer', required: true, full: true, defaultValue: title, placeholder: 'Ej.: Llamar para confirmar si acepta el precio' },
    { name: 'dueDate', label: 'Fecha', type: 'date', required: true },
    { name: 'priority', label: 'Prioridad', type: 'select', required: true, defaultValue: 'MEDIA', options: [...PRIORITIES] },
    ...(users ? [{ name: 'assignedToId', label: 'Responsable', type: 'select' as const, options: users, defaultValue: assignee, placeholder: 'Yo', full: true }] : []),
    { name: 'description', label: 'Detalle', type: 'textarea' },
  ]
}
