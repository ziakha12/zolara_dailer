/** Server-rendered dashboard pieces. Charts are plain SVG: no chart library needed. */
import { card } from "./ui";

export function Kpi({ label, value, hint, icon, tone = "accent" }: {
  label: string; value: React.ReactNode; hint?: React.ReactNode; icon: React.ReactNode; tone?: "accent" | "teal" | "rose" | "amber";
}) {
  const tones = {
    accent: "bg-accent-soft text-accent-text", teal: "bg-chart-2/15 text-chart-2",
    rose: "bg-chart-3/15 text-chart-3", amber: "bg-chart-4/15 text-chart-4",
  };
  return (
    <div className={`${card} flex items-start gap-4 p-5`}>
      <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${tones[tone]}`}>{icon}</span>
      <div className="min-w-0">
        <p className="text-sm font-medium text-muted">{label}</p>
        <p className="mt-0.5 text-3xl font-bold tabular-nums tracking-tight">{value}</p>
        {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
      </div>
    </div>
  );
}

export const Mini = ({ label, value }: { label: string; value: React.ReactNode }) => (
  <div className="rounded-xl border border-line bg-surface px-4 py-3">
    <p className="text-xs font-medium text-muted">{label}</p>
    <p className="mt-0.5 text-lg font-semibold tabular-nums">{value}</p>
  </div>
);

export const Panel = ({ title, note, children, className = "" }: { title: string; note?: string; children: React.ReactNode; className?: string }) => (
  <section className={`${card} min-w-0 p-5 ${className}`}>
    <div className="mb-4 flex items-baseline justify-between gap-3">
      <h2 className="font-semibold">{title}</h2>
      {note && <span className="text-xs text-muted">{note}</span>}
    </div>
    {children}
  </section>
);

/** Round the top of the chart up to a tidy number that splits into 4 equal steps */
const niceMax = (n: number) => {
  if (n <= 4) return 4;
  const step = n / 4, p = 10 ** Math.floor(Math.log10(step));
  return 4 * p * [1, 2, 2.5, 5, 10].find((m) => m * p >= step)!;
};

export type Bar = { label: string; a: number; b: number };

/** Stacked bars: outbound (a) and inbound (b) calls per day or month */
export function BarChart({ data, aName, bName }: { data: Bar[]; aName: string; bName: string }) {
  if (!data.length) return <p className="py-16 text-center text-sm text-faint">No calls in this period</p>;
  const W = 720, H = 240, L = 34, B = 26, T = 8, R = 6;
  const max = niceMax(Math.max(...data.map((d) => d.a + d.b)));
  const iw = W - L - R, ih = H - B - T, slot = iw / data.length, bw = Math.min(34, slot * 0.62);
  const y = (v: number) => T + ih - (v / max) * ih;
  const ticks = [0, 1, 2, 3, 4].map((i) => (max / 4) * i);
  const every = Math.ceil(data.length / 8);
  return (
    <div>
      {/* on a phone the chart scrolls sideways instead of shrinking its labels */}
      <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Calls over time" className="h-auto w-full min-w-[560px]">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="stroke-line" strokeDasharray={t ? "3 4" : undefined} />
            <text x={L - 8} y={y(t) + 4} textAnchor="end" className="fill-faint text-[11px]">{Math.round(t)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = L + slot * i + (slot - bw) / 2;
          const ha = (d.a / max) * ih, hb = (d.b / max) * ih;
          return (
            <g key={d.label}>
              <title>{`${d.label}: ${d.a} ${aName}, ${d.b} ${bName}`}</title>
              {d.a > 0 && <rect x={x} y={y(d.a)} width={bw} height={ha} rx={3} className="fill-chart-1" />}
              {d.b > 0 && <rect x={x} y={y(d.a) - hb} width={bw} height={hb} rx={3} className="fill-chart-2" />}
              {i % every === 0 && <text x={x + bw / 2} y={H - 8} textAnchor="middle" className="fill-faint text-[11px]">{d.label.slice(data.length > 12 && d.label.length > 7 ? 5 : 0)}</text>}
            </g>
          );
        })}
      </svg>
      </div>
      <div className="mt-2 flex gap-5 text-xs text-muted">
        <span className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-sm bg-chart-1" />{aName}</span>
        <span className="flex items-center gap-2"><i className="h-2.5 w-2.5 rounded-sm bg-chart-2" />{bName}</span>
      </div>
    </div>
  );
}

export type Slice = { label: string; value: number; color: string; dot: string };

/** Ring chart with the main figure in the middle */
export function Donut({ slices, center, caption }: { slices: Slice[]; center: React.ReactNode; caption: string }) {
  const total = slices.reduce((s, x) => s + x.value, 0);
  const R = 52, C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <div className="flex flex-wrap items-center justify-center gap-6">
      <div className="relative h-40 w-40 shrink-0">
        <svg viewBox="0 0 140 140" role="img" aria-label={caption} className="h-full w-full -rotate-90">
          <circle cx="70" cy="70" r={R} fill="none" strokeWidth="16" className="stroke-surface-2" />
          {total > 0 && slices.filter((s) => s.value > 0).map((s) => {
            const len = (s.value / total) * C, el = (
              <circle key={s.label} cx="70" cy="70" r={R} fill="none" strokeWidth="16" strokeLinecap="butt"
                strokeDasharray={`${Math.max(0, len - 2)} ${C}`} strokeDashoffset={-offset} className={s.color}>
                <title>{`${s.label}: ${s.value}`}</title>
              </circle>
            );
            offset += len;
            return el;
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-bold tabular-nums">{center}</span>
          <span className="text-[11px] text-muted">{caption}</span>
        </div>
      </div>
      <ul className="flex flex-col gap-2 text-sm">
        {slices.map((s) => (
          <li key={s.label} className="flex items-center gap-2.5">
            <i className={`h-2.5 w-2.5 rounded-full ${s.dot}`} />
            <span className="text-muted">{s.label}</span>
            <b className="ml-auto pl-4 tabular-nums">{s.value}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Horizontal bars, one per agent */
export function Leaderboard({ rows }: { rows: { name: string; calls: number; sub: string; href?: string }[] }) {
  const peak = Math.max(1, ...rows.map((r) => r.calls));
  if (!rows.length) return <p className="py-8 text-center text-sm text-faint">No agent activity yet</p>;
  return (
    <ul className="flex flex-col gap-4">
      {rows.map((r) => (
        <li key={r.name}>
          <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
            <span className="flex items-center gap-2 font-medium">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-accent-soft text-[11px] font-bold text-accent-text">{r.name.slice(0, 1).toUpperCase()}</span>
              {r.name}
            </span>
            <span className="text-xs text-muted">{r.sub} · <b className="text-fg">{r.calls}</b> calls</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-surface-2">
            <div className="h-full rounded-full bg-gradient-to-r from-chart-1 to-chart-2" style={{ width: `${(r.calls / peak) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
