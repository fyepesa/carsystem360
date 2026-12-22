import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { apiGuard, audit } from '@/lib/authz';
import { badRequest, parseBody, serverError } from '@/lib/api';

export const dynamic = 'force-dynamic';

const schema = z.object({ active: z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]) });

/** Activar o desactivar un usuario (solo Administrador). No se borra: queda trazabilidad. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('users.manage');
  if (!g.ok) return g.response;
  const { id } = await params;
  const p = await parseBody(req, schema);
  if (!p.ok) return p.response;
  const active = p.data.active;

  try {
    const target = await prisma.user.findUnique({ where: { id }, select: { id: true, email: true, roleCode: true, active: true, deletedAt: true } });
    if (!target || target.deletedAt) return badRequest('Usuario no encontrado.', 404);
    if (target.roleCode === 'ADMIN' && g.user.role !== 'ADMIN') return badRequest('Solo un Administrador puede activar o desactivar a otro Administrador.', 403);
    if (!active && target.id === g.user.id) return badRequest('No puede desactivar su propio usuario.');
    if (!active && target.roleCode === 'ADMIN') {
      const admins = await prisma.user.count({ where: { roleCode: 'ADMIN', active: true, deletedAt: null } });
      if (admins <= 1) return badRequest('Debe quedar al menos un administrador activo.');
    }
    await prisma.user.update({ where: { id }, data: { active } });
    await audit(g.user, active ? 'ACTIVAR_USUARIO' : 'DESACTIVAR_USUARIO', 'User', id, { email: target.email });
    return NextResponse.json({ ok: true, message: `Usuario ${target.email} ${active ? 'activado' : 'desactivado'}.` });
  } catch (e) {
    return serverError('Error al cambiar estado de usuario', e);
  }
}
