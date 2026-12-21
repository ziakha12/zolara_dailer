"use client";
import { useEffect, useState } from "react";
import { Avatar } from "./ui";

type Member = { id: string; name: string; status: "free" | "busy" | "offline"; since: string | null; direction: string | null };
type Waiting = { position: number; from: string; since: string };
type Team = { agents: Member[]; waiting: number; oldestWaiting: string | null; queue?: Waiting[] };

const clock = (from: string | null, now: number) => {
  if (!from) return "";
  const s = Math.max(0, Math.floor((now - new Date(from).getTime()) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Live board: who is free, who is on a call (with a timer), who is offline, and how many callers are waiting */
export default function TeamStatus({ meId }: { meId?: string }) {
  const [team, setTeam] = useState<Team | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/team", { cache: "no-store" }).then((r) => { if (r.status === 401) window.location.href = "/login"; return r.ok ? r.json() : null; }).then((t) => alive && t && setTeam(t)).catch(() => {});
    load();
    const poll = setInterval(() => document.visibilityState === "visible" && load(), 4000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { alive = false; clearInterval(poll); clearInterval(tick); };
  }, []);

  if (!team) return <p className="py-6 text-center text-sm text-faint">Loading…</p>;
  const order = { busy: 0, free: 1, offline: 2 } as const;
  const list = [...team.agents].sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name));
  return (
    <div>
      {team.waiting > 0 && (
        <div className="mb-3 rounded-xl bg-warn/20 px-3 py-2 text-sm text-fg">
          <div className="flex items-center gap-2 font-semibold">
            <span className="h-2 w-2 animate-pulse rounded-full bg-warn" />
            {team.waiting} {team.waiting === 1 ? "caller is" : "callers are"} waiting in the queue
          </div>
          <ol className="mt-1.5 flex flex-col gap-1">
            {(team.queue ?? []).slice(0, 8).map((w) => (
              <li key={w.position} className="flex items-center gap-2">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-warn/40 text-xs font-bold">{w.position}</span>
                <span className="min-w-0 flex-1 truncate tabular-nums">{w.from}</span>
                <span className="tabular-nums font-medium">{clock(w.since, now)}</span>
              </li>
            ))}
            {(team.queue?.length ?? 0) > 8 && <li className="text-xs text-muted">+ {(team.queue?.length ?? 0) - 8} more</li>}
          </ol>
        </div>
      )}
      <ul className="flex flex-col gap-2.5">
        {list.map((a) => (
          <li key={a.id} className="flex items-center gap-3 text-sm">
            <Avatar name={a.name} size={30} />
            <span className="min-w-0 flex-1 truncate font-medium">{a.name}{a.id === meId && <span className="ml-1.5 text-xs font-normal text-muted">(you)</span>}</span>
            {a.status === "busy" && <span className="inline-flex items-center gap-1.5 rounded-full bg-bad/15 px-2.5 py-0.5 text-xs font-semibold text-fg"><i className="h-1.5 w-1.5 rounded-full bg-bad" />On a call · <span className="tabular-nums">{clock(a.since, now)}</span></span>}
            {a.status === "free" && <span className="inline-flex items-center gap-1.5 rounded-full bg-ok/15 px-2.5 py-0.5 text-xs font-semibold text-fg"><i className="h-1.5 w-1.5 rounded-full bg-ok" />Free</span>}
            {a.status === "offline" && <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-faint">Offline</span>}
          </li>
        ))}
        {!list.length && <li className="py-4 text-center text-faint">No agents yet</li>}
      </ul>
    </div>
  );
}
