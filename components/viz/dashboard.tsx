'use client';

/**
 * Dashboard — renderiza un manifiesto de tableros (KPI, área, barras, embudo, burbujas, lollipop y tablas)
 * con Recharts. El manifiesto describe los paneles; `data` trae las filas por clave.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Funnel,
  FunnelChart,
  LabelList,
  Line,
  LineChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
  Legend,
} from 'recharts';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { cn } from '@/lib/utils';

export type VizRows = Record<string, unknown>[];
export type VizData = Record<string, VizRows>;
export type VizTile = {
  id: string;
  type: string;
  data: string;
  span?: number;
  title?: string;
  subtitle?: string;
  insight?: string;
  where?: Record<string, unknown>;
  [field: string]: unknown;
};
export type VizManifest = {
  title: string;
  eyebrow?: string;
  subtitle?: string;
  data_as_of?: string;
  theme?: string;
  sources?: { id: string; label: string }[];
  colors?: Record<string, string>;
  tiles: VizTile[];
};

type Column = { field: string; label: string; format?: string; bar?: boolean };
type Series = { field: string; label: string };
type StatusTone = 'healthy' | 'watch' | 'at-risk';

const PALETTE = ['hsl(var(--chart-2))', 'hsl(var(--chart-1))', 'hsl(var(--chart-3))', 'hsl(var(--chart-4))', 'hsl(var(--chart-5))'];
const TOKEN: Record<string, string> = {
  accent: 'hsl(var(--chart-2))',
  ink: 'hsl(var(--chart-1))',
  pos: 'hsl(var(--success))',
  neg: 'hsl(var(--destructive))',
};
const GRID = 'hsl(var(--border))';
const AXIS = 'hsl(var(--muted-foreground))';

const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function formatValue(value: unknown, format?: string, unit?: string): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string' && !Number.isFinite(Number(value))) return value;
  const n = num(value);
  let out: string;
  switch (format) {
    case 'currency_compact': {
      const abs = Math.abs(n);
      if (abs >= 1_000_000_000) out = `$${(n / 1_000_000_000).toLocaleString('es-CO', { maximumFractionDigits: 1 })} MM`;
      else if (abs >= 1_000_000) out = `$${(n / 1_000_000).toLocaleString('es-CO', { maximumFractionDigits: 1 })} M`;
      else if (abs >= 1_000) out = `$${(n / 1_000).toLocaleString('es-CO', { maximumFractionDigits: 0 })} mil`;
      else out = `$${Math.round(n).toLocaleString('es-CO')}`;
      break;
    }
    case 'currency':
      out = `$${Math.round(n).toLocaleString('es-CO')}`;
      break;
    case 'percent':
      out = `${(n * 100).toLocaleString('es-CO', { maximumFractionDigits: 1 })} %`;
      break;
    case 'integer':
      out = Math.round(n).toLocaleString('es-CO');
      break;
    default:
      out = n.toLocaleString('es-CO', { maximumFractionDigits: 1 });
  }
  return unit ? `${out} ${unit}` : out;
}

const colorFor = (manifest: VizManifest, field: string, i: number) =>
  TOKEN[manifest.colors?.[field] ?? ''] ?? PALETTE[i % PALETTE.length];

const SPAN: Record<number, string> = {
  3: 'lg:col-span-3',
  4: 'lg:col-span-4',
  5: 'lg:col-span-5',
  6: 'lg:col-span-6',
  7: 'lg:col-span-7',
  8: 'lg:col-span-8',
  12: 'lg:col-span-12',
};

function sortRows(rows: VizRows, sort: unknown, valueField?: string): VizRows {
  const copy = [...rows];
  if (sort === 'desc' && valueField) return copy.sort((a, b) => num(b[valueField]) - num(a[valueField]));
  if (sort === 'asc' && valueField) return copy.sort((a, b) => num(a[valueField]) - num(b[valueField]));
  if (sort && typeof sort === 'object') {
    const { field, dir } = sort as { field: string; dir?: 'asc' | 'desc' };
    const sign = dir === 'desc' ? -1 : 1;
    return copy.sort((a, b) => {
      const av = a[field];
      const bv = b[field];
      if (typeof av === 'number' || typeof bv === 'number') return sign * (num(av) - num(bv));
      return sign * String(av ?? '').localeCompare(String(bv ?? ''), 'es');
    });
  }
  return copy;
}

function TooltipBox({ active, payload, label, format }: { active?: boolean; payload?: any[]; label?: unknown; format?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
      {label !== undefined && <p className="mb-1 font-medium">{String(label)}</p>}
      {payload.map((p) => (
        <p key={String(p.dataKey ?? p.name)} className="flex items-center gap-2">
          <span className="inline-block h-2 w-2 rounded-full" style={{ background: p.color ?? p.payload?.fill }} />
          <span className="text-muted-foreground">{p.name}:</span>
          <span className="font-mono">{formatValue(p.value, format)}</span>
        </p>
      ))}
    </div>
  );
}

function Panel({ tile, children }: { tile: VizTile; children: React.ReactNode }) {
  return (
    <section className={cn('col-span-12 flex break-inside-avoid flex-col rounded-xl border bg-card p-4 text-card-foreground shadow-sm sm:p-5', SPAN[tile.span ?? 12] ?? 'lg:col-span-12')}>
      {tile.title && <h3 className="font-display text-base font-semibold tracking-tight">{tile.title}</h3>}
      {tile.subtitle && <p className="text-xs text-muted-foreground">{tile.subtitle}</p>}
      <div className="mt-3 flex-1">{children}</div>
      {tile.insight && <p className="mt-3 border-t pt-3 text-sm text-muted-foreground">{tile.insight}</p>}
    </section>
  );
}

function KpiTile({ tile, rows }: { tile: VizTile; rows: VizRows }) {
  const where = tile.where ?? {};
  const row = rows.find((r) => Object.entries(where).every(([k, v]) => r[k] === v));
  if (!row) return null;
  const format = String(row.format ?? '');
  const delta = num(row.delta);
  const goodUp = (row.good_when ?? 'up') === 'up';
  const good = delta === 0 ? null : delta > 0 === goodUp;
  const spark = (Array.isArray(row.spark) ? row.spark : []).map((v, i) => ({ i, v: num(v) }));
  const color = TOKEN[String(tile.accent ?? 'accent')] ?? TOKEN.accent;
  const Icon = delta > 0 ? ArrowUpRight : delta < 0 ? ArrowDownRight : Minus;
  return (
    <section className={cn('col-span-12 break-inside-avoid rounded-xl border bg-card p-4 shadow-sm sm:col-span-6', SPAN[tile.span ?? 3])}>
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{String(row.label ?? '')}</p>
      <p className="mt-1 font-display text-2xl font-semibold tracking-tight">{formatValue(row.value, format)}</p>
      <div className="mt-1 flex items-center gap-1 text-xs">
        {delta !== 0 && (
          <span className={cn('flex items-center font-medium', good ? 'text-success' : 'text-destructive')}>
            <Icon className="h-3.5 w-3.5" />
            {format === 'percent' && Math.abs(delta) < 1
              ? `${(delta * 100).toLocaleString('es-CO', { maximumFractionDigits: 1 })} pts`
              : `${(delta * 100).toLocaleString('es-CO', { maximumFractionDigits: 1 })} %`}
          </span>
        )}
        <span className="truncate text-muted-foreground">{String(row.delta_label ?? '')}</span>
      </div>
      {spark.length > 1 && (
        <div className="mt-2 h-10">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={spark}>
              <Line type="monotone" dataKey="v" stroke={color} strokeWidth={2} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

function AreaTile({ tile, rows, manifest }: { tile: VizTile; rows: VizRows; manifest: VizManifest }) {
  const series = (tile.series as Series[]) ?? [];
  const format = tile.format as string | undefined;
  return (
    <div className="h-72">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={rows} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={GRID} vertical={false} />
          <XAxis dataKey={String(tile.x)} tick={{ fill: AXIS, fontSize: 11 }} tickLine={false} axisLine={{ stroke: GRID }} />
          <YAxis tick={{ fill: AXIS, fontSize: 11 }} tickLine={false} axisLine={false} width={72} tickFormatter={(v) => formatValue(v, format)} />
          <Tooltip content={<TooltipBox format={format} />} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {series.map((s, i) => {
            const c = colorFor(manifest, s.field, i);
            return (
              <Area
                key={s.field}
                type="monotone"
                dataKey={s.field}
                name={s.label}
                stackId={tile.stacked ? 'stack' : undefined}
                stroke={c}
                fill={c}
                fillOpacity={0.35}
                strokeWidth={2}
              />
            );
          })}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function BarTile({ tile, rows, lollipop = false }: { tile: VizTile; rows: VizRows; lollipop?: boolean }) {
  const category = String(tile.category);
  const value = String(tile.value);
  const format = tile.format as string | undefined;
  const unit = tile.unit as string | undefined;
  const data = sortRows(rows, tile.sort ?? (lollipop ? 'desc' : undefined), value);
  const height = Math.max(180, data.length * 34 + 30);
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 56, left: 8, bottom: 4 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={GRID} horizontal={false} />
          <XAxis type="number" tick={{ fill: AXIS, fontSize: 11 }} tickLine={false} axisLine={false} tickFormatter={(v) => formatValue(v, format)} />
          <YAxis type="category" dataKey={category} width={140} tick={{ fill: AXIS, fontSize: 11 }} tickLine={false} axisLine={false} />
          <Tooltip content={<TooltipBox format={format} />} cursor={{ fill: 'hsl(var(--muted))', opacity: 0.4 }} />
          <Bar dataKey={value} name={tile.title ?? value} fill={TOKEN.accent} radius={[0, 4, 4, 0]} barSize={lollipop ? 6 : 18}>
            <LabelList dataKey={value} position="right" className="fill-foreground text-[11px]" formatter={(v: unknown) => formatValue(v, format, unit)} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function FunnelTile({ tile, rows }: { tile: VizTile; rows: VizRows }) {
  const category = String(tile.category);
  const value = String(tile.value);
  const data = rows.map((r, i) => ({ name: String(r[category]), value: num(r[value]), fill: PALETTE[i % PALETTE.length] }));
  return (
    <div>
      <ResponsiveContainer width="100%" height={240}>
        <FunnelChart>
          <Tooltip content={<TooltipBox format="integer" />} />
          <Funnel dataKey="value" data={data} isAnimationActive>
            {data.map((d) => (
              <Cell key={d.name} fill={d.fill} />
            ))}
            <LabelList position="center" fill="#fff" stroke="none" dataKey="value" fontSize={12} formatter={(v: unknown) => formatValue(v, 'integer')} />
          </Funnel>
        </FunnelChart>
      </ResponsiveContainer>
      <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        {data.map((d) => (
          <li key={d.name} className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: d.fill }} />
            <span className="text-muted-foreground">{d.name}:</span>
            <span className="font-mono">{formatValue(d.value, 'integer')}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function BubbleTile({ tile, rows }: { tile: VizTile; rows: VizRows }) {
  const x = String(tile.x);
  const y = String(tile.y);
  const size = String(tile.size);
  const category = String(tile.category);
  const xf = tile.x_format as string | undefined;
  const yf = tile.y_format as string | undefined;
  const data = rows.map((r) => ({ ...r, __name: String(r[category]) }));
  return (
    <div className="h-80">
      <ResponsiveContainer width="100%" height="100%">
        <ScatterChart margin={{ top: 8, right: 16, left: 0, bottom: 8 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={GRID} />
          <XAxis type="number" dataKey={x} name={String(tile.x_label ?? x)} tick={{ fill: AXIS, fontSize: 11 }} tickFormatter={(v) => formatValue(v, xf)} />
          <YAxis type="number" dataKey={y} name={String(tile.y_label ?? y)} width={64} tick={{ fill: AXIS, fontSize: 11 }} tickFormatter={(v) => formatValue(v, yf)} />
          <ZAxis type="number" dataKey={size} range={[60, 900]} name={String(tile.size_label ?? size)} />
          <Tooltip
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const r = payload[0].payload as Record<string, unknown>;
              return (
                <div className="rounded-md border bg-popover px-3 py-2 text-xs shadow-md">
                  <p className="mb-1 font-medium">{String(r.__name)}</p>
                  <p>{String(tile.x_label ?? x)}: {formatValue(r[x], xf)}</p>
                  <p>{String(tile.y_label ?? y)}: {formatValue(r[y], yf)}</p>
                  <p>{String(tile.size_label ?? size)}: {formatValue(r[size], tile.size_format as string)}</p>
                </div>
              );
            }}
          />
          <Scatter data={data} fill={TOKEN.accent} fillOpacity={0.6} stroke={TOKEN.ink} />
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}

const TONE_CLASS: Record<StatusTone, string> = {
  healthy: 'bg-success/15 text-success',
  watch: 'bg-warning/15 text-warning',
  'at-risk': 'bg-destructive/15 text-destructive',
};

function TableTile({ tile, rows }: { tile: VizTile; rows: VizRows }) {
  const columns = (tile.columns as Column[]) ?? [];
  const statusMap = (tile.status_map as Record<string, { tone: StatusTone; label: string }>) ?? {};
  const data = sortRows(rows, tile.sort);
  const maxAbs = useMemo(() => {
    const out: Record<string, number> = {};
    for (const c of columns.filter((c) => c.bar)) out[c.field] = Math.max(1, ...data.map((r) => Math.abs(num(r[c.field]))));
    return out;
  }, [columns, data]);
  if (!data.length) return <p className="py-6 text-center text-sm text-muted-foreground">Sin registros.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead>
          <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
            {columns.map((c) => (
              <th key={c.field} className={cn('px-2 py-2 font-medium', c.format && c.format !== 'status' && 'text-right')}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((r, i) => (
            <tr key={i} className="border-b last:border-0 hover:bg-muted/40">
              {columns.map((c) => {
                const v = r[c.field];
                if (c.format === 'status') {
                  const s = statusMap[String(v)];
                  return (
                    <td key={c.field} className="px-2 py-2">
                      <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', s ? TONE_CLASS[s.tone] : 'bg-muted text-muted-foreground')}>
                        {s?.label ?? String(v ?? '—')}
                      </span>
                    </td>
                  );
                }
                if (c.bar) {
                  const n = num(v);
                  const pct = (Math.abs(n) / maxAbs[c.field]) * 100;
                  return (
                    <td key={c.field} className="px-2 py-2 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <div className="hidden h-2 w-24 overflow-hidden rounded bg-muted sm:block">
                          <div className={cn('h-full rounded', n < 0 ? 'bg-destructive' : 'bg-accent')} style={{ width: `${pct}%` }} />
                        </div>
                        <span className="font-mono text-xs">{formatValue(v, c.format)}</span>
                      </div>
                    </td>
                  );
                }
                return (
                  <td key={c.field} className={cn('px-2 py-2', c.format && 'text-right font-mono text-xs')}>
                    {c.format ? formatValue(v, c.format) : String(v ?? '—')}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export type DashboardProps = { manifest: VizManifest; data: VizData; dataAsOf?: string; className?: string };

export function Dashboard({ manifest, data, dataAsOf, className }: DashboardProps) {
  const asOf = dataAsOf ?? manifest.data_as_of;
  const sources = Object.fromEntries((manifest.sources ?? []).map((s) => [s.id, s.label]));
  return (
    <div className={cn('px-4 pb-10 pt-4 sm:px-6 lg:px-8', className)}>
      <header className="mb-5">
        {manifest.eyebrow && <p className="text-xs font-medium uppercase tracking-wide text-accent">{manifest.eyebrow}</p>}
        <h2 className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">{manifest.title}</h2>
        {manifest.subtitle && <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{manifest.subtitle}</p>}
        {asOf && (
          <p className="mt-1 font-mono text-xs text-muted-foreground">
            Datos al {new Date(asOf).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Bogota' })}
          </p>
        )}
      </header>
      <div className="grid grid-cols-12 gap-4">
        {manifest.tiles.map((tile) => {
          const rows = data[tile.data] ?? [];
          if (tile.type === 'kpi') return <KpiTile key={tile.id} tile={tile} rows={rows} />;
          let body: React.ReactNode;
          switch (tile.type) {
            case 'area':
              body = <AreaTile tile={tile} rows={rows} manifest={manifest} />;
              break;
            case 'bar':
              body = <BarTile tile={tile} rows={rows} />;
              break;
            case 'lollipop':
              body = <BarTile tile={tile} rows={rows} lollipop />;
              break;
            case 'funnel':
              body = <FunnelTile tile={tile} rows={rows} />;
              break;
            case 'bubble':
              body = <BubbleTile tile={tile} rows={rows} />;
              break;
            case 'table':
              body = <TableTile tile={tile} rows={rows} />;
              break;
            default:
              body = <p className="text-sm text-muted-foreground">Tipo de gráfico no soportado: {tile.type}</p>;
          }
          return (
            <Panel key={tile.id} tile={tile}>
              {rows.length ? body : <p className="py-6 text-center text-sm text-muted-foreground">Sin datos para este periodo.</p>}
              {typeof tile.source === 'string' && sources[tile.source] && (
                <p className="mt-2 text-[11px] text-muted-foreground">Fuente: {sources[tile.source]}</p>
              )}
            </Panel>
          );
        })}
      </div>
    </div>
  );
}

export type DashboardPayload = { data: VizData; data_as_of?: string };

/** Consulta una ruta JSON `{ data, data_as_of }` y la refresca cada `refreshMs` (0 = una sola vez). */
/**
 * Datos del tablero. `initial` es la primera carga hecha en el servidor (la página la inicia en cuanto llega la
 * petición, en paralelo con la descarga del JavaScript); con ella no se repite la consulta al montar y solo
 * quedan las actualizaciones periódicas. Sin `initial`, consulta `url` al montar.
 */
export function useDashboardData(url: string, refreshMs = 60_000, initial?: DashboardPayload | null) {
  const [state, setState] = useState<{ data: VizData; dataAsOf?: string; error?: string }>(() =>
    initial ? { data: initial.data, dataAsOf: initial.data_as_of } : { data: {} },
  );
  const hasInitial = !!initial;
  useEffect(() => {
    let alive = true;
    const tick = async (force = false) => {
      if (!force && document.visibilityState === 'hidden') return; // pestaña oculta: no gasta consultas
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const payload = (await res.json()) as DashboardPayload;
        if (alive) setState({ data: payload.data, dataAsOf: payload.data_as_of });
      } catch (e) {
        if (alive) setState((s) => ({ ...s, error: e instanceof Error ? e.message : String(e) }));
      }
    };
    if (!hasInitial) tick(true);
    const id = refreshMs > 0 ? window.setInterval(() => tick(), refreshMs) : undefined;
    return () => {
      alive = false;
      if (id !== undefined) window.clearInterval(id);
    };
  }, [url, refreshMs, hasInitial]);
  return state;
}
