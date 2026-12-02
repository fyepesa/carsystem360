import { NextResponse } from 'next/server';
import { AuthError } from 'next-auth';
import { signIn } from '@/auth';
import { prisma } from '@/lib/db';
import { homeFor } from '@/lib/rbac';
import { rateLimit, clientIp } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

/** Inicio de sesión programático: valida credenciales y crea la cookie de sesión. */
export async function POST(req: Request) {
  let body: { email?: string; password?: string } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 });
  }
  const email = String(body?.email ?? '').trim().toLowerCase();
  const password = String(body?.password ?? '');
  if (!email || !password) return NextResponse.json({ error: 'Correo y contraseña son obligatorios.' }, { status: 400 });
  // Frena ataques de fuerza bruta: 10 intentos por minuto por IP y 10 cada 15 minutos por cuenta.
  const porIp = rateLimit(`login-ip:${clientIp(req)}`, 10, 60_000);
  const porCuenta = rateLimit(`login-cuenta:${email}`, 10, 15 * 60_000);
  const bloqueo = !porIp.ok ? porIp : !porCuenta.ok ? porCuenta : null;
  if (bloqueo && !bloqueo.ok) {
    return NextResponse.json({ error: `Demasiados intentos. Intente de nuevo en ${bloqueo.retryAfterSec} s.` }, { status: 429, headers: { 'Retry-After': String(bloqueo.retryAfterSec) } });
  }
  try {
    await signIn('credentials', { email, password, redirect: false });
  } catch (e) {
    if (e instanceof AuthError) {
      const code = (e as AuthError & { code?: string })?.code;
      const msg = code === 'inactivo' ? 'El usuario está inactivo. Contacte al administrador.' : 'Correo o contraseña incorrectos.';
      return NextResponse.json({ error: msg }, { status: 401 });
    }
    console.error('Error en inicio de sesión', e);
    return NextResponse.json({ error: 'No fue posible iniciar sesión.' }, { status: 500 });
  }
  const user = await prisma.user.findUnique({ where: { email }, select: { roleCode: true, name: true } });
  return NextResponse.json({ ok: true, name: user?.name ?? email, role: user?.roleCode ?? 'CLIENTE', redirectTo: homeFor(user?.roleCode) });
}
