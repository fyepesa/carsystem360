import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/lib/db';
import { apiGuard, audit } from '@/lib/authz';
import { badRequest, optText, parseBody, reqText, serverError } from '@/lib/api';
import { createWithSerial } from '@/lib/consecutivos';
import { CONSENT, CUSTOMER_CHANNELS, PAYMENT_TERMS } from '@/lib/catalogs';
import { recordConsent } from '@/lib/privacidad';

export const dynamic = 'force-dynamic';

const schema = z.object({
  name: reqText('El nombre o razón social', 120),
  type: z.enum(['TALLER', 'PARTICULAR'], { error: 'Seleccione el tipo de cliente.' }),
  contactName: optText(120),
  phone: optText(30),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .optional()
    .transform((v) => v || undefined)
    .refine((v) => !v || z.email().safeParse(v).success, { message: 'Correo inválido.' }),
  city: optText(60),
  zone: optText(60),
  preferredChannel: z.enum(CUSTOMER_CHANNELS, { error: 'Canal preferido inválido.' }).optional(),
  paymentTerms: z.enum(PAYMENT_TERMS, { error: 'Condición de pago inválida.' }).optional(),
  dataConsent: z.enum(CONSENT, { error: 'Autorización de datos inválida.' }).optional(),
  specialty: optText(160),
});

const clean = (s?: string | null) => (s ?? '').trim().replace(/\s+/g, ' ');
/** Mismo nombre sin distinguir mayúsculas ni tildes. */
const sameName = (a?: string | null, b?: string | null) => clean(a).localeCompare(clean(b), 'es', { sensitivity: 'base' }) === 0;
const digits = (s?: string | null) => (s ?? '').replace(/\D/g, '');

/** Registrar cliente en el CRM (Administrador, Coordinación comercial, Asesor comercial). */
export async function POST(req: Request) {
  const g = await apiGuard('crm.create');
  if (!g.ok) return g.response;
  const p = await parseBody(req, schema);
  if (!p.ok) return p.response;
  const d = p.data;

  try {
    const existing = await prisma.customer.findMany({ where: { deletedAt: null }, select: { code: true, name: true, phone: true, email: true } });
    const phoneDigits = digits(d.phone);
    const dup = existing.find(
      (c) =>
        sameName(c.name, d.name) ||
        (d.email && c.email && c.email.toLowerCase() === d.email) ||
        (phoneDigits.length >= 7 && c.phone && !c.phone.includes('*') && digits(c.phone).endsWith(phoneDigits.slice(-10))),
    );
    if (dup) return badRequest(`Ya existe un cliente con esos datos: ${dup.code} · ${dup.name}. Revise antes de crear un duplicado.`, 409);

    const creditDays = d.paymentTerms === 'Crédito 15 días' ? 15 : d.paymentTerms === 'Crédito 30 días' ? 30 : null;
    const customer = await createWithSerial('cliente', async (code, tx) => {
      const c = await tx.customer.create({
        data: {
          code,
          name: d.name,
          type: d.type,
          contactName: d.contactName ?? null,
          phone: d.phone ?? null,
          email: d.email ?? null,
          city: d.city ?? null,
          zone: d.zone ?? null,
          preferredChannel: d.preferredChannel ?? null,
          paymentTerms: d.paymentTerms ?? null,
          creditDays,
          dataConsent: d.dataConsent ?? 'No registrado',
          specialty: d.specialty ?? null,
          registeredAt: new Date(),
          sourceFile: 'crm',
          createdById: g.user.id,
        },
        select: { id: true, code: true, name: true },
      });
      // Autorización declarada por el asesor: queda en el historial (Ley 1581). Debe existir el soporte (formato, llamada, mensaje).
      if (d.dataConsent === 'Sí' || d.dataConsent === 'No') {
        await recordConsent(tx, {
          customerId: c.id, purpose: 'TRATAMIENTO', status: d.dataConsent === 'Sí' ? 'OTORGADA' : 'NEGADA', channel: 'Asesor (registro de cliente)',
          evidence: d.preferredChannel ? `Declarada por el asesor; canal ${d.preferredChannel}` : 'Declarada por el asesor', recordedBy: { id: g.user.id, name: g.user.name },
        });
      }
      return c;
    });
    await audit(g.user, 'CREAR_CLIENTE', 'Customer', customer.id, { code: customer.code, name: customer.name });
    return NextResponse.json({ ok: true, id: customer.id, message: `Cliente ${customer.code} · ${customer.name} registrado.` }, { status: 201 });
  } catch (e) {
    return serverError('Error al registrar cliente', e);
  }
}
