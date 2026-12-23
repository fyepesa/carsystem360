import { NextResponse } from 'next/server';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { apiGuard, audit } from '@/lib/authz';
import { badRequest, editText, isUniqueViolation, parseBody, reqText, serverError } from '@/lib/api';
import { revokeResetLinks } from '@/lib/clave';
import { DEMO_LOCKED, isLockedDemo } from '@/lib/demo';
import { claimEmail, emailInUse, releaseEmail } from '@/lib/plataforma/directorio';
import { PRINCIPAL_ID } from '@/lib/plataforma/tenancy';
import { ROLE_CODES, type RoleCode } from '@/lib/rbac';

export const dynamic = 'force-dynamic';

const schema = z.object({
  active: z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]).optional(),
  name: reqText('El nombre', 120).optional(),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email({ error: 'Correo inválido.' })).optional(),
  phone: editText(30),
  roleCode: z.enum(ROLE_CODES as [RoleCode, ...RoleCode[]], { error: 'Seleccione un rol válido.' }).optional(),
  employeeCode: editText(10),
  customerCode: editText(20),
}).refine((d) => Object.values(d).some((v) => v !== undefined), { message: 'No hay cambios por guardar.' });

/** Rechazo con mensaje para la persona; deshace la transacción. */
class Rejected extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

/** Editar un usuario o activarlo y desactivarlo (users.manage). No se borra: queda trazabilidad. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await apiGuard('users.manage');
  if (!g.ok) return g.response;
  const { id } = await params;
  const p = await parseBody(req, schema);
  if (!p.ok) return p.response;
  const d = p.data;
  const isTenant = g.user.companyId !== PRINCIPAL_ID;
  let claimed: string | null = null;

  try {
    const target = await prisma.user.findUnique({ where: { id }, include: { customer: { select: { code: true } } } });
    if (!target || target.deletedAt) return badRequest('Usuario no encontrado.', 404);
    const self = target.id === g.user.id;
    const isAdmin = g.user.role === 'ADMIN';
    const role = d.roleCode ?? target.roleCode;
    const email = d.email ?? target.email;
    const active = d.active ?? target.active;
    const emailChanged = email !== target.email;
    const roleChanged = role !== target.roleCode;

    if (!isAdmin && target.roleCode === 'ADMIN') return badRequest('Solo un Administrador puede modificar a otro Administrador.', 403);
    if (!isAdmin && role === 'ADMIN') return badRequest('Solo un Administrador puede asignar el rol Administrador.', 403);
    if (self && !active) return badRequest('No puede desactivar su propio usuario.');
    if (self && roleChanged) return badRequest('No puede cambiar su propio rol. Pídaselo a otro Administrador.');
    if (emailChanged || roleChanged) {
      if (isLockedDemo(target.email)) return badRequest(DEMO_LOCKED, 403);
      if (target.roleCode === 'ADMIN' && isLockedDemo(g.user.email)) return badRequest('Desde una cuenta de demostración no se cambian el correo ni el rol de un Administrador.', 403);
    }

    const data: Prisma.UserUncheckedUpdateInput = { name: d.name, phone: d.phone, email, roleCode: role, active };

    // Vínculos: el portal necesita una ficha de cliente; el asesor, un colaborador; ninguno tiene los dos.
    if (role === 'CLIENTE') {
      data.employeeCode = null;
      const code = d.customerCode === undefined ? target.customer?.code : d.customerCode;
      if (!code) return badRequest('Para el rol Cliente escriba el código de la ficha de cliente que se vinculará.');
      const c = await prisma.customer.findUnique({ where: { code }, select: { id: true, deletedAt: true, portalUser: { select: { id: true } } } });
      if (!c || (c.deletedAt && c.id !== target.customerId)) return badRequest(`No existe la ficha de cliente ${code}.`);
      if (c.portalUser && c.portalUser.id !== id) return badRequest('Esa ficha de cliente ya tiene un usuario del portal.', 409);
      data.customerId = c.id;
    } else {
      data.customerId = null;
      const code = d.employeeCode === undefined ? target.employeeCode : d.employeeCode;
      if (role === 'ASESOR' && !code) return badRequest('Para el rol Asesor comercial seleccione el colaborador: así solo verá sus propios clientes y cotizaciones.');
      if (code && code !== target.employeeCode) {
        const e = await prisma.employee.findUnique({ where: { code }, select: { user: { select: { id: true } } } });
        if (!e) return badRequest('El colaborador seleccionado no existe.');
        if (e.user && e.user.id !== id) return badRequest(`El colaborador ${code} ya tiene un usuario asignado.`, 409);
      }
      data.employeeCode = code;
    }

    if (emailChanged) {
      if ((await prisma.user.findUnique({ where: { email }, select: { id: true } })) || (await emailInUse(email))) {
        return badRequest('Ya existe un usuario con este correo (el correo es único en toda la plataforma).', 409);
      }
      if (isTenant) {
        await claimEmail(email, g.user.companyId);
        claimed = email;
      }
    }

    await prisma.$transaction(async (tx) => {
      if (target.roleCode === 'ADMIN' && target.active && (!active || role !== 'ADMIN')) {
        // Un cambio a la vez: dos administradores que se quitan el rol al mismo tiempo no dejan la empresa sin ninguno.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('usuarios.administradores'))`;
        if ((await tx.user.count({ where: { roleCode: 'ADMIN', active: true, deletedAt: null, id: { not: id } } })) === 0) {
          throw new Rejected('Debe quedar al menos un administrador activo.');
        }
      }
      await tx.user.update({ where: { id }, data });
    });
    claimed = null;
    if (emailChanged) {
      if (isTenant) await releaseEmail(target.email);
      await revokeResetLinks(g.user.companyId, id); // el enlace pudo llegar al correo anterior
    }
    if (!active) await revokeResetLinks(g.user.companyId, id);

    const only = d.active !== undefined && Object.keys(d).length === 1;
    if (only) {
      await audit(g.user, active ? 'ACTIVAR_USUARIO' : 'DESACTIVAR_USUARIO', 'User', id, { email: target.email });
      return NextResponse.json({ ok: true, message: `Usuario ${target.email} ${active ? 'activado' : 'desactivado'}.` });
    }
    const before = { nombre: target.name, email: target.email, telefono: target.phone, rol: target.roleCode, colaborador: target.employeeCode, activo: target.active };
    const after = { nombre: d.name ?? target.name, email, telefono: d.phone === undefined ? target.phone : d.phone, rol: role, colaborador: data.employeeCode, activo: active };
    const changes = Object.fromEntries(Object.entries(after).filter(([k, v]) => v !== before[k as keyof typeof before]).map(([k, v]) => [k, `${before[k as keyof typeof before] ?? 'vacío'} → ${v ?? 'vacío'}`]));
    if (data.customerId !== target.customerId) changes.ficha = data.customerId ? `vinculada ${d.customerCode ?? ''}`.trim() : 'desvinculada';
    await audit(g.user, 'EDITAR_USUARIO', 'User', id, { usuario: email, ...changes });
    return NextResponse.json({ ok: true, message: `Usuario ${email} actualizado.` });
  } catch (e) {
    if (claimed) await releaseEmail(claimed).catch((err) => console.error('No se pudo liberar el correo', err));
    if (e instanceof Rejected) return badRequest(e.message, e.status);
    if (isUniqueViolation(e)) return badRequest('El correo, el colaborador o la ficha ya están asignados a otro usuario.', 409);
    return serverError('Error al editar el usuario', e);
  }
}
