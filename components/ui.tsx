import Link from "next/link";
import type { Filters } from "@/lib/filters";
import { pageLink, RANGES } from "@/lib/filters";
import { TZ } from "@/lib/format";

export const input = "rounded-xl border border-line bg-surface px-3 py-2 text-sm text-fg placeholder:text-faint transition focus:border-accent focus:outline-none focus:ring-4 focus:ring-accent/15";
export const button = "inline-flex items-center justify-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-accent-hover active:scale-[0.98] disabled:opacity-40";
export const ghost = "inline-flex items-center justify-center gap-2 rounded-xl border border-line bg-surface px-3 py-1.5 text-sm font-medium text-fg transition hover:bg-surface-2 active:scale-[0.98]";
export const card = "rounded-2xl border border-line bg-surface p-4 shadow-card";

export const Title = ({ children, note }: { children: React.ReactNode; note?: string }) => (
  <div className="mb-5">
    <h1 className="text-2xl font-bold tracking-tight">{children}</h1>
    {note && <p className="mt-1 text-sm text-muted">{note}</p>}
  </div>
);

export const SectionTitle = ({ children, note }: { children: React.ReactNode; note?: string }) => (
  <div className="mb-3 mt-8 flex flex-wrap items-baseline gap-x-3">
    <h2 className="text-base font-semibold">{children}</h2>
    {note && <span className="text-xs text-muted">{note}</span>}
  </div>
);

export function Table({ head, rows, empty = "No records found" }: { head: string[]; rows: React.ReactNode[][]; empty?: string }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-card">
      <table className="w-full text-left text-sm">
        <thead className="bg-surface-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
          <tr>{head.map((h, i) => <th key={i} className="whitespace-nowrap px-4 py-3">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((r, i) => (
            <tr key={i} className="transition hover:bg-surface-2/60">
              {r.map((c, j) => <td key={j} className="whitespace-nowrap px-4 py-3">{c}</td>)}
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={head.length} className="px-4 py-10 text-center text-faint">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

const good = "bg-ok text-ok-fg", bad = "bg-bad text-bad-fg", warn = "bg-warn text-warn-fg";
const colors: Record<string, string> = {
  completed: good, saved: good, delivered: good, received: good, online: good, answered: good, sent: good,
  missed: bad, failed: bad, sending_failed: bad, delivery_failed: bad, disabled: bad,
  ringing: warn, pending: warn, queued: warn, sending: warn, connecting: warn,
};

export const Badge = ({ value }: { value: string }) => (
  <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${colors[value] ?? "bg-surface-2 text-muted"}`}>
    <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" />
    {value.replaceAll("_", " ")}
  </span>
);

export function FilterBar({ f, agents, show = [] }: { f: Filters; agents?: { id: string; name: string }[]; show?: ("direction" | "group" | "search")[] }) {
  const field = (label: string, el: React.ReactNode) => (
    <label className="flex flex-col gap-1 text-xs font-medium text-muted">{label}{el}</label>
  );
  return (
    <form method="get" className={`${card} mb-5 flex flex-wrap items-end gap-3`}>
      {field("Period", <select name="range" defaultValue={f.range} key={f.range} className={input}>
        {Object.entries(RANGES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>)}
      {field("Month", <input type="month" name="month" defaultValue={f.month} className={input} />)}
      {field("From (custom)", <input type="date" name="from" defaultValue={f.from} key={f.from} className={input} />)}
      {field("To (custom)", <input type="date" name="to" defaultValue={f.to} key={f.to} className={input} />)}
      {agents && field("Agent", <select name="agent" defaultValue={f.agent} key={"a" + f.agent} className={input}>
        <option value="">All agents</option>
        {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>)}
      {show.includes("direction") && field("Direction", <select name="direction" defaultValue={f.direction} className={input}>
        <option value="">Both</option><option value="outbound">Outbound</option><option value="inbound">Inbound</option>
      </select>)}
      {show.includes("group") && field("Group", <select name="group" defaultValue={f.group} className={input}>
        <option value="day">By day</option><option value="month">By month</option>
      </select>)}
      {show.includes("search") && field("Number search", <input name="search" defaultValue={f.search} placeholder="+1555..." className={input} />)}
      <button className={button}>Apply filters</button>
      <p className="w-full text-xs text-faint">Showing {f.from} to {f.to} ({TZ})</p>
    </form>
  );
}

export function Pager({ f, total, size }: { f: Filters; total: number; size: number }) {
  const pages = Math.max(1, Math.ceil(total / size));
  return (
    <div className="mt-4 flex items-center justify-between text-sm text-muted">
      <span>{total} records · page {f.page} / {pages}</span>
      <span className="flex gap-2">
        {f.page > 1 && <Link className={ghost} href={pageLink(f, f.page - 1)}>Previous</Link>}
        {f.page < pages && <Link className={ghost} href={pageLink(f, f.page + 1)}>Next</Link>}
      </span>
    </div>
  );
}

/** Round brand mark used on the login page, sidebar and agent bar */
export const Logo = ({ size = 36 }: { size?: number }) => (
  <span style={{ width: size, height: size }} className="flex shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-accent to-chart-2 text-white shadow-md">
    <svg viewBox="0 0 24 24" width={size * 0.55} height={size * 0.55} fill="currentColor" aria-hidden><path d="M6 3h3l2 5-2.500 1.500a11 11 0 0 0 6 6L16 13l5 2v3a3 3 0 0 1-3 3C10 21 3 14 3 6a3 3 0 0 1 3-3z" /></svg>
  </span>
);

/** Profile picture made from the name: initials on a colour that is always the same for that name */
const AVATAR_HUES = [262, 222, 190, 160, 24, 340, 290, 45];
export function Avatar({ name, size = 36, className = "" }: { name: string; size?: number; className?: string }) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials = ((words[0]?.[0] ?? "?") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase();
  let h = 0;
  for (const ch of name.trim().toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = AVATAR_HUES[h % AVATAR_HUES.length];
  return (
    <span aria-hidden className={`inline-flex shrink-0 select-none items-center justify-center rounded-full font-bold text-white ${className}`}
      style={{ width: size, height: size, fontSize: size * 0.4, background: `linear-gradient(135deg, hsl(${hue} 80% 58%), hsl(${(hue + 40) % 360} 75% 45%))` }}>
      {initials}
    </span>
  );
}
