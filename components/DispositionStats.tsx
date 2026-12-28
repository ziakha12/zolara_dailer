import { kindDot } from "./DispositionBadge";

/** How calls ended: a bar per outcome, and a reminder of answered calls that have none yet */
export default function DispositionStats({ rows, without }: { rows: { name: string; kind: string; n: number }[]; without: number }) {
  const total = rows.reduce((s, r) => s + r.n, 0);
  const peak = Math.max(1, ...rows.map((r) => r.n));
  return (
    <div>
      <ul className="flex flex-col gap-3">
        {rows.slice(0, 10).map((r) => (
          <li key={r.name} className="text-sm">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2"><i className={`h-2 w-2 shrink-0 rounded-full ${kindDot[r.kind] ?? kindDot.neutral}`} /><span className="truncate font-medium">{r.name}</span></span>
              <span className="shrink-0 text-xs text-muted"><b className="text-fg">{r.n}</b> · {Math.round((r.n / total) * 100)}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-surface-2"><div className={`h-full rounded-full ${kindDot[r.kind] ?? kindDot.neutral}`} style={{ width: `${(r.n / peak) * 100}%` }} /></div>
          </li>
        ))}
        {!rows.length && <li className="py-6 text-center text-sm text-faint">No outcomes recorded in this period</li>}
      </ul>
      {without > 0 && <p className="mt-4 rounded-xl bg-warn/20 px-3 py-2 text-xs text-fg">{without} answered {without === 1 ? "call has" : "calls have"} no outcome yet</p>}
    </div>
  );
}
