import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { emailInUse, registerEmail } from '@/lib/plataforma/directorio';
import { apiGuard, audit } from '@/lib/authz';
import { ROLE_CODES, roleName, type RoleCode } from '@/lib/rbac';
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api';

export const dynamic = 'force-dynamic';

const schema = z.object({
  name: reqText('El nombre', 120),
  email: z.string({ error: 'El correo es obligatorio.' }).trim().toLowerCase().pipe(z.email({ error: 'Correo inválido.' })),
  roleCode: z.enum(ROLE_CODES as [RoleCode, ...RoleCode[]], { error: 'Seleccione un rol válido.' }),
  password: z.string({ error: 'La contraseña es obligatoria.' }).min(8, { message: 'La contraseña debe tener al menos 8 caracteres.' }).max(100),
  phone: optText(30),
  employeeCode: optText(10),
  customerCode: optText(20),
});

/** Crear usuario (solo Administrador: users.manage). */
export async function POST(req: Request) {
  const g = await apiGuard('users.manage');
  if (!g.ok) return g.response;
  const p = await parseBody(req, schema);
  if (!p.ok) return p.response;
  const d = p.data;
  // Un rol con «gestionar usuarios» no puede fabricarse un administrador.
  if (d.roleCode === 'ADMIN' && g.user.role !== 'ADMIN') return badRequest('Solo un Administrador puede crear otro Administrador.', 403);

  try {
    if ((await prisma.user.findUnique({ where: { email: d.email }, select: { id: true } })) || (await emailInUse(d.email))) {
      return badRequest('Ya existe un usuario con este correo (el correo es único en toda la plataforma).', 409);
    }
    let customerId: string | null = null;
    if (d.roleCode === 'CLIENTE') {
      if (!d.customerCode) return badRequest('Para el rol Cliente seleccione la ficha de cliente que se vinculará.');
      const c = await prisma.customer.findUnique({ where: { code: d.customerCode }, select: { id: true, portalUser: { select: { id: true } } } });
      if (!c) return badRequest('La ficha de cliente seleccionada no existe.');
      if (c.portalUser) return badRequest('Esa ficha de cliente ya tiene un usuario del portal.', 409);
      customerId = c.id;
    }
    let employeeCode: string | null = null;
    if (d.employeeCode && d.roleCode !== 'CLIENTE') {
      const e = await prisma.employee.findUnique({ where: { code: d.employeeCode }, select: { code: true, user: { select: { id: true } } } });
      if (!e) return badRequest('El colaborador seleccionado no existe.');
      if (e.user) return badRequest(`El colaborador ${e.code} ya tiene un usuario asignado.`, 409);
      employeeCode = e.code;
    }
    if (d.roleCode === 'ASESOR' && !employeeCode) {
      return badRequest('Para el rol Asesor comercial seleccione el colaborador: así solo verá sus propios clientes y cotizaciones.');
    }

    const user = await prisma.user.create({
      data: { name: d.name, email: d.email, password: await bcrypt.hash(d.password, 10), phone: d.phone ?? null, roleCode: d.roleCode, employeeCode, customerId },
      select: { id: true, email: true, roleCode: true },
    });
    await registerEmail(user.email, g.user.companyId);
    await audit(g.user, 'CREAR_USUARIO', 'User', user.id, { email: user.email, rol: user.roleCode, employeeCode });
    return NextResponse.json({ ok: true, id: user.id, message: `Usuario ${user.email} creado con el rol ${roleName(user.roleCode)}.` }, { status: 201 });
  } catch (e) {
    return serverError('Error al crear usuario', e);
  }
}
