// Utilidades compartidas para las rutas API de acciones (validación, códigos consecutivos, errores).
import { NextResponse, after } from 'next/server';
import { z } from 'zod';
import { Prisma } from '@prisma/client';

export async function readJson(req: Request): Promise<unknown | null> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

export function badRequest(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

/** Valida el cuerpo con zod y devuelve el primer mensaje en español si falla. */
export async function parseBody<T extends z.ZodTypeAny>(
  req: Request,
  schema: T,
): Promise<{ ok: true; data: z.infer<T> } | { ok: false; response: NextResponse }> {
  const raw = await readJson(req);
  if (raw === null) return { ok: false, response: badRequest('Solicitud inválida.') };
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues?.[0];
    return { ok: false, response: badRequest(issue?.message ?? 'Datos inválidos.') };
  }
  return { ok: true, data: parsed.data };
}

/** Texto opcional: cadena vacía → undefined. */
export const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { message: `Máximo ${max} caracteres.` })
    .optional()
    .transform((v) => (v ? v : undefined));

/** Cantidades por línea de un documento (recepción de compra, devolución). */
export const lineQtys = z.array(z.object({
  id: z.string().min(1).max(40),
  quantity: z.coerce.number({ error: 'Cantidad inválida.' }).int({ message: 'Las cantidades deben ser enteras.' }).min(0, { message: 'Las cantidades no pueden ser negativas.' }).max(100_000, { message: 'Cantidad demasiado grande.' }),
  seen: z.coerce.number().int().min(0),
})).min(1, { message: 'Indique las cantidades.' }).max(300)

/** Campo de un formulario de edición: ausente = no se toca; vacío = se borra (null). */
export const editText = (max: number) =>
  z.string().trim().max(max, { message: `Máximo ${max} caracteres.` }).transform((v) => v || null).optional();

export const reqText = (label: string, max: number, min = 2) =>
  z
    .string({ error: `${label} es obligatorio.` })
    .trim()
    .min(min, { message: `${label} es obligatorio (mínimo ${min} caracteres).` })
    .max(max, { message: `${label}: máximo ${max} caracteres.` });

/** Fecha opcional en formato AAAA-MM-DD (se guarda al mediodía de Bogotá para no cambiar de día). */
export const optDate = (label: string) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (!v) return undefined;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) {
        ctx.addIssue({ code: 'custom', message: `${label}: fecha inválida.` });
        return z.NEVER;
      }
      return new Date(`${v}T12:00:00-05:00`);
    });

/** Siguiente código consecutivo a partir de los existentes, p. ej. C012 → C013, PQR-10 → PQR-11. */
export function nextCode(existing: string[], prefix: string, pad: number): string {
  const re = new RegExp(`^${prefix.replace(/[-]/g, '\\-')}(\\d+)$`);
  let max = 0;
  for (const c of existing) {
    const m = re.exec(c);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}${String(max + 1).padStart(pad, '0')}`;
}

export function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}

/** Reintenta la creación si otro usuario tomó el mismo código consecutivo al mismo tiempo. */
export async function withCodeRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let last: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (!isUniqueViolation(e)) throw e;
    }
  }
  throw last;
}

export function serverError(context: string, e: unknown) {
  console.error(context, e);
  // Monitoreo: guarda el error (sin datos personales) después de responder. Fuera de una petición
  // (pruebas, scripts) after() no está disponible y solo queda el console.error.
  try {
    after(async () => {
      const { registrarError } = await import('@/lib/monitoreo');
      await registrarError(context, e);
    });
  } catch {
    /* sin contexto de petición */
  }
  return NextResponse.json({ error: 'No fue posible completar la acción. Intente nuevamente.' }, { status: 500 });
}
