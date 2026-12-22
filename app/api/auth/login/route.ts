import { NextResponse } from 'next/server';
import { AuthError } from 'next-auth';
import { signIn } from '@/auth';
import { prisma } from '@/lib/db';
import { homeFor } from '@/lib/rbac';

export const dynamic = 'force-dynamic';

/** Inicio de sesión programático: valida credenciales y crea la cookie de sesión. */
export async function POST(req: Request) {
  // Solo JSON: un formulario de otro sitio no puede iniciar sesión en el navegador de la víctima (login CSRF).
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 415 });
  }
  let body: { email?: string; password?: string } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 });
  }
  const email = String(body?.email ?? '').trim().toLowerCase();
  const password = String(body?.password ?? '');
  if (!email || !password) return NextResponse.json({ error: 'Correo y contraseña son obligatorios.' }, { status: 400 });
  // El límite de intentos (por IP y por cuenta) se aplica en authorize (auth.ts), común a todas las rutas de ingreso.
  try {
    await signIn('credentials', { email, password, redirect: false });
  } catch (e) {
    if (e instanceof AuthError) {
      const code = (e as AuthError & { code?: string })?.code;
      if (code === 'limite') return NextResponse.json({ error: 'Demasiados intentos. Espere unos minutos e intente de nuevo.' }, { status: 429 });
      const msg = code === 'inactivo' ? 'El usuario está inactivo. Contacte al administrador.' : 'Correo o contraseña incorrectos.';
      return NextResponse.json({ error: msg }, { status: 401 });
    }
    console.error('Error en inicio de sesión', e);
    return NextResponse.json({ error: 'No fue posible iniciar sesión.' }, { status: 500 });
  }
  const user = await prisma.user.findUnique({ where: { email }, select: { roleCode: true, name: true } });
  return NextResponse.json({ ok: true, name: user?.name ?? email, role: user?.roleCode ?? 'CLIENTE', redirectTo: homeFor(user?.roleCode) });
}
