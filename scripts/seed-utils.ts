import fs from 'fs';
import path from 'path';
import { parse } from 'csv/sync';

export type Row = Record<string, string>;

const DIRS = [path.join(process.cwd(), 'data', 'seed'), '/home/ubuntu/Uploads'];

export function readCsv(file: string): Row[] {
  for (const dir of DIRS) {
    const p = path.join(dir, file);
    if (fs.existsSync(p)) {
      const raw = fs.readFileSync(p, 'utf-8');
      return parse(raw, { columns: true, skip_empty_lines: true, trim: true, bom: true }) as Row[];
    }
  }
  throw new Error(`No se encontró el archivo ${file}`);
}

export const v = (s?: string | null): string | null => {
  const t = (s ?? '').trim();
  return t === '' ? null : t;
};

export const num = (s?: string | null): number | null => {
  const t = v(s);
  if (t === null) return null;
  const n = Number(t.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

export const int = (s?: string | null): number | null => {
  const n = num(s);
  return n === null ? null : Math.round(n);
};

/** Fecha local de Medellín (UTC-5) */
export const day = (s?: string | null, time?: string | null): Date | null => {
  const d = v(s);
  if (!d) return null;
  const t = v(time) ?? '00:00';
  const date = new Date(`${d}T${t.length === 5 ? t : '00:00'}:00-05:00`);
  return Number.isNaN(date.getTime()) ? null : date;
};

export const addDays = (d: Date, n: number): Date => new Date(d.getTime() + n * 86_400_000);

const MAKES = ['Mazda', 'Renault', 'Chevrolet', 'Toyota', 'Kia', 'Nissan'];

export interface CompatRow {
  make: string;
  model: string;
  yearFrom: number | null;
  yearTo: number | null;
  engine: string | null;
  notes: string | null;
  needsConfirmation: boolean;
}

/** Convierte el texto libre de compatibilidad en filas estructuradas (mejor esfuerzo, sin inventar datos). */
export function parseCompatibility(text?: string | null): CompatRow[] {
  const out: CompatRow[] = [];
  let lastMake: string | null = null;
  for (const segRaw of (text ?? '').split(';')) {
    let seg = segRaw.trim();
    if (!seg) continue;
    const notes: string[] = [];
    const parts = seg.split('·');
    seg = (parts?.[0] ?? '').trim();
    if (parts.length > 1) notes.push(parts.slice(1).join('·').trim());
    let yearFrom: number | null = null;
    let yearTo: number | null = null;
    const ym = seg.match(/\((\d{4})\s*[–-]\s*(\d{4})\)/);
    if (ym) {
      yearFrom = Number(ym[1]);
      yearTo = Number(ym[2]);
      seg = seg.replace(ym[0], '').trim();
    }
    const paren = seg.match(/\(([^)]*)\)/);
    if (paren) {
      notes.push(paren[1] ?? '');
      seg = seg.replace(paren[0], '').trim();
    }
    const first = seg.split(/\s+/)?.[0] ?? '';
    let make: string | null = lastMake;
    let rest = seg;
    if (MAKES.includes(first)) {
      make = first;
      rest = seg.slice(first.length).trim();
    }
    if (!make) continue;
    lastMake = make;
    let engine: string | null = null;
    if (/^motor\s/i.test(rest)) {
      engine = rest.replace(/^motor\s+/i, '');
      rest = 'Varios (según motor)';
    }
    const models = rest.split(/,\s*|\s+y\s+/).map((s: string) => s.trim()).filter(Boolean);
    for (const model of models.length ? models : ['Varios']) {
      out.push({ make, model, yearFrom, yearTo, engine, notes: notes.join(' · ') || null, needsConfirmation: !ym });
    }
  }
  return out;
}

export function parseVehicle(text?: string | null): { make: string; model: string; year: number | null } | null {
  const m = (text ?? '').trim().match(/^(\S+)\s+(.+?)\s+(\d{4})$/);
  if (!m) return null;
  return { make: m[1] ?? '', model: m[2] ?? '', year: Number(m[3]) };
}

export function slug(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}
