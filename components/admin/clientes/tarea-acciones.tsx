import { ActionDialog } from '@/components/admin/action-dialog'

export interface TaskRow { id: string; title: string; assignedToId: string | null; dueDate: Date }

const day = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(d)

/** Botones «Cerrar» y «Reprogramar» de un seguimiento pendiente. `users` solo para quien asigna a otras personas. */
export function TaskActions({ task, users }: { task: TaskRow; users?: { value: string; label: string }[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      <ActionDialog label="Cerrar" title="Cerrar seguimiento" description={task.title} endpoint={`/api/crm/tareas/${task.id}`} method="PATCH" fixed={{ accion: 'CERRAR' }} icon="check" size="sm" submitLabel="Cerrar seguimiento"
        fields={[
          { name: 'estado', label: '¿Se hizo?', type: 'select', required: true, defaultValue: 'COMPLETADA', options: [{ value: 'COMPLETADA', label: 'Sí, se hizo' }, { value: 'CANCELADA', label: 'Ya no aplica' }] },
          { name: 'proximo', label: 'Próximo seguimiento', type: 'date', hint: 'Opcional: deja programado el siguiente.' },
          { name: 'resultado', label: 'Resultado', type: 'textarea', required: true, placeholder: 'Ej.: Pidió esperar hasta el viernes.' },
        ]} />
      <ActionDialog label="Reprogramar" title="Reprogramar seguimiento" description={task.title} endpoint={`/api/crm/tareas/${task.id}`} method="PATCH" fixed={{ accion: 'REPROGRAMAR' }} icon="clipboard" variant="outline" size="sm" submitLabel="Reprogramar"
        fields={[
          { name: 'dueDate', label: 'Nueva fecha', type: 'date', required: true, defaultValue: day(task.dueDate) },
          ...(users ? [{ name: 'assignedToId', label: 'Responsable', type: 'select' as const, options: users, defaultValue: task.assignedToId ?? undefined, placeholder: 'Sin cambios' }] : []),
        ]} />
    </div>
  )
}
