import { ago, fmtDate, fmtTime } from "@/lib/format";
import type { SessionDoc } from "@/lib/db";
import { ghost } from "./ui";

/** Browsers a user is logged in on. `action` is a server action that receives the hidden fields + `sid`. */
export default function Sessions({ list, currentSid, action, hidden = {}, label = "Log out" }: {
  list: SessionDoc[]; currentSid?: string; action: (form: FormData) => Promise<void>; hidden?: Record<string, string>; label?: string;
}) {
  if (!list.length) return <p className="py-4 text-sm text-faint">Not logged in anywhere.</p>;
  return (
    <ul className="divide-y divide-line">
      {list.map((s) => {
        const active = Date.now() - s.lastSeenAt.getTime() < 5 * 60_000;
        return (
          <li key={s._id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${active ? "bg-ok" : "bg-faint"}`} title={active ? "Active now" : "Idle"} />
            <div className="min-w-0 flex-1 leading-snug">
              <p className="flex flex-wrap items-center gap-2 font-medium">
                {s.device}
                {s._id === currentSid && <span className="rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent-text">This device</span>}
              </p>
              <p className="text-xs text-muted">
                IP {s.ip} · signed in {fmtDate(s.createdAt)} {fmtTime(s.createdAt)} · {active ? "active now" : `last active ${ago(s.lastSeenAt)}`}
              </p>
            </div>
            <form action={action}>
              {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
              <input type="hidden" name="sid" value={s._id} />
              <button className={ghost}>{s._id === currentSid ? "Log out here" : label}</button>
            </form>
          </li>
        );
      })}
    </ul>
  );
}
