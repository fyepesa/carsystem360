import { randomUUID } from 'node:crypto';
import NextAuth, { CredentialsSignin } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import { PrismaAdapter } from '@auth/prisma-adapter';
import bcrypt from 'bcryptjs';
import { basePrisma } from '@/lib/db';
import { PRINCIPAL, clientForSchema, tenantById } from '@/lib/plataforma/tenancy';
import { passwordStamp } from '@/lib/clave';
import { ipFrom, loginBlocked, recordLoginFailure } from '@/lib/login-guard';

class InactiveUserError extends CredentialsSignin {
  code = 'inactivo';
}

class TooManyAttemptsError extends CredentialsSignin {
  code = 'limite';
}

class CompanyPendingError extends CredentialsSignin {
  code = 'empresa_pendiente';
}

class CompanyRejectedError extends CredentialsSignin {
  code = 'empresa_rechazada';
}

class CompanySuspendedError extends CredentialsSignin {
  code = 'empresa_suspendida';
}

// Con un correo inexistente también se compara una contraseña: así el tiempo de respuesta no revela qué cuentas existen.
let dummy: Promise<string> | null = null;
const dummyHash = () => (dummy ??= bcrypt.hash(randomUUID(), 10));

/** Si el correo es de una solicitud de empresa aún sin aprobar, explica el estado en vez de «clave incorrecta». */
async function companyRequestStatus(email: string, password: string): Promise<void> {
  const req = await basePrisma.company.findFirst({
    where: { adminEmail: email, provisionedAt: null },
    orderBy: { createdAt: 'desc' },
    select: { status: true, adminPasswordHash: true },
  });
  const ok = await bcrypt.compare(password, req?.adminPasswordHash ?? (await dummyHash()));
  if (!req?.adminPasswordHash || !ok) return;
  if (req.status === 'RECHAZADA') throw new CompanyRejectedError();
  throw new CompanyPendingError();
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: PrismaAdapter(basePrisma),
  trustHost: true,
  session: { strategy: 'jwt', maxAge: 8 * 60 * 60 }, // jornada laboral: 8 horas
  pages: { signIn: '/login', error: '/login' },
  providers: [
    Credentials({
      name: 'Correo y contraseña',
      credentials: {
        email: { label: 'Correo', type: 'email' },
        password: { label: 'Contraseña', type: 'password' },
      },
      async authorize(raw, request) {
        const email = String(raw?.email ?? '').trim().toLowerCase().slice(0, 254);
        const password = String(raw?.password ?? '');
        if (!email || !password) return null;
        // Fuerza bruta: límite por IP y por cuenta antes de consultar la contraseña.
        const ip = ipFrom(request?.headers);
        if ((await loginBlocked(basePrisma, email, ip)) !== null) throw new TooManyAttemptsError();
        // Multiempresa: el directorio dice en qué empresa está el correo; si no aparece, es de la principal.
        const dir = await basePrisma.userDirectory.findUnique({ where: { email } });
        const tenant = dir ? await tenantById(dir.companyId) : PRINCIPAL;
        const db = tenant ? clientForSchema(tenant.schema) : null;
        const user = db ? await db.user.findUnique({ where: { email } }) : null;
        const ok = !!user?.password && !user?.deletedAt && (await bcrypt.compare(password, user.password));
        if (!user || !ok || !db || !tenant) {
          if (!user) await companyRequestStatus(email, password);
          await recordLoginFailure(basePrisma, email, ip);
          return null;
        }
        if (dir) {
          const company = await basePrisma.company.findUnique({ where: { id: dir.companyId }, select: { status: true } });
          if (company?.status === 'SUSPENDIDA') throw new CompanySuspendedError();
          if (company?.status !== 'APROBADA') throw new CompanyPendingError();
        }
        if (!user.active) throw new InactiveUserError();
        await db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
        await db.auditLog.create({
          data: { userId: user.id, userName: user.name ?? user.email, action: 'INICIO_SESION', entity: 'User', entityId: user.id },
        });
        return { id: user.id, name: user.name ?? user.email, email: user.email, role: user.roleCode, companyId: tenant.companyId, stamp: passwordStamp(user.password) };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = String(user?.id ?? '');
        token.role = user?.role ?? 'CLIENTE';
        token.companyId = user?.companyId ?? 'principal';
        token.stamp = user?.stamp;
      }
      return token;
    },
    async session({ session, token }) {
      if (session?.user) {
        session.user.id = String(token?.id ?? '');
        session.user.role = token?.role ?? 'CLIENTE';
        session.user.companyId = token?.companyId ?? 'principal';
        session.user.stamp = token?.stamp;
      }
      return session;
    },
  },
});
