import NextAuth, { CredentialsSignin } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import { PrismaAdapter } from '@auth/prisma-adapter';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/db';

class InactiveUserError extends CredentialsSignin {
  code = 'inactivo';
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
      async authorize(raw) {
        const email = String(raw?.email ?? '').trim().toLowerCase();
        const password = String(raw?.password ?? '');
        if (!email || !password) return null;
        const user = await prisma.user.findUnique({ where: { email } });
        if (!user?.password || user?.deletedAt) return null;
        const ok = await bcrypt.compare(password, user.password);
        if (!ok) return null;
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
