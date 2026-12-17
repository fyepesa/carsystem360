import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { emailInUse, registerEmail } from '@/lib/plataforma/directorio';
import { sharedRateLimit, clientIp } from '@/lib/rate-limit';
import { withConsent } from '@/lib/email-marketing-rules';
import { recordConsent, requestMeta } from '@/lib/privacidad';

export const dynamic = 'force-dynamic';

const schema = z.object({
  name: z.string().trim().min(2, { message: 'Ingrese su nombre completo.' }).max(120),
  email: z.string().trim().toLowerCase().email({ message: 'Correo inválido.' }),
  password: z
    .string()
    .min(8, { message: 'La contraseña debe tener al menos 8 caracteres.' })
    .max(100),
  phone: z.string().trim().max(30).optional(),
  city: z.string().trim().max(60).optional(),
  // Ley 1581 de 2012: sin autorización de tratamiento no se crea la cuenta (la casilla del formulario es obligatoria).
  dataConsent: z.literal(true, { error: 'Debe autorizar el tratamiento de datos personales para crear la cuenta.' }),
  promoConsent: z.boolean().optional(),
});

/** Autorregistro exclusivo para clientes. Los usuarios internos los crea un administrador. */
export async function POST(req: Request) {
  const rl = await sharedRateLimit(`registro:${clientIp(req)}`, 5, 60 * 60_000);
  if (!rl.ok) return NextResponse.json({ error: `Demasiados registros desde esta conexión. Intente en ${Math.ceil(rl.retryAfterSec / 60)} min.` }, { status: 429 });
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 });
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues?.[0]?.message ?? 'Datos inválidos.' }, { status: 400 });
  }
  const { name, email, password, phone, city, dataConsent, promoConsent } = parsed.data;
  const exists = (await prisma.user.findUnique({ where: { email }, select: { id: true } })) || (await emailInUse(email));
  if (exists) return NextResponse.json({ error: 'Ya existe una cuenta con este correo.' }, { status: 409 });

  try {
    const hash = await bcrypt.hash(password, 10);
    const code = `CW-${Date.now().toString(36).toUpperCase()}`;
    const user = await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.create({
        data: {
          code, name, type: 'PARTICULAR', email, phone: phone || null, city: city || null, contactName: name,
          preferredChannel: 'Portal web', acquisitionChannel: 'Autorregistro portal',
          dataConsent: dataConsent ? 'Sí' : 'No registrado', registeredAt: new Date(), sourceFile: 'portal',
          commPreferences: promoConsent && dataConsent ? withConsent(null, 'promociones', 'autorizado', `autorregistro portal ${new Date().toISOString().slice(0, 10)}`) : null,
        },
      });
      const u = await tx.user.create({ data: { name, email, password: hash, phone: phone || null, roleCode: 'CLIENTE', customerId: customer.id } });
      const meta = requestMeta(req);
      const consent = { customerId: customer.id, channel: 'Portal (registro)', ip: meta.ip, userAgent: meta.userAgent, recordedBy: { name } };
      await recordConsent(tx, { ...consent, purpose: 'TRATAMIENTO', status: 'OTORGADA', evidence: 'Casilla de autorización del registro en el portal' });
      await recordConsent(tx, { ...consent, purpose: 'PROMOCIONES', status: promoConsent ? 'OTORGADA' : 'NEGADA', evidence: promoConsent ? 'Casilla de promociones marcada' : 'Casilla de promociones sin marcar' });
      await tx.auditLog.create({ data: { userId: u.id, userName: name, action: 'REGISTRO_CLIENTE', entity: 'User', entityId: u.id } });
      return u;
    });
    await registerEmail(email);
    return NextResponse.json({ ok: true, id: user.id }, { status: 201 });
  } catch (e) {
    console.error('Error en registro', e);
    return NextResponse.json({ error: 'No fue posible crear la cuenta.' }, { status: 500 });
  }
}
