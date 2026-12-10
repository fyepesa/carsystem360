import NextAuth, { CredentialsSignin } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import { PrismaAdapter } from '@auth/prisma-adapter';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';
import { ipFrom, loginBlocked, recordLoginFailure } from '@/lib/login-guard';

class InactiveUserError extends CredentialsSignin {
  code = 'inactivo';
}

class TooManyAttemptsError extends CredentialsSignin {
  code = 'limite';
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: PrismaAdapter(prisma),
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
        if ((await loginBlocked(prisma, email, ip)) !== null) throw new TooManyAttemptsError();
        const user = await prisma.user.findUnique({ where: { email } });
        const ok = !!user?.password && !user?.deletedAt && (await bcrypt.compare(password, user.password));
        if (!user || !ok) {
          await recordLoginFailure(prisma, email, ip);
          return null;
        }
        if (!user.active) throw new InactiveUserError();
        await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
        await prisma.auditLog.create({
          data: { userId: user.id, userName: user.name ?? user.email, action: 'INICIO_SESION', entity: 'User', entityId: user.id },
        });
        return { id: user.id, name: user.name ?? user.email, email: user.email, role: user.roleCode };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.id = String(user?.id ?? '');
        token.role = user?.role ?? 'CLIENTE';
      }
      return token;
    },
    async session({ session, token }) {
      if (session?.user) {
        session.user.id = String(token?.id ?? '');
        session.user.role = token?.role ?? 'CLIENTE';
      }
      return session;
    },
  },
});
