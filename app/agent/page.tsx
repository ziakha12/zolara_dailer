"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { ChatIcon, PhoneIcon } from "@/components/Icons";
import { api } from "@/components/Softphone";
import TeamStatus from "@/components/TeamStatus";
import DispositionBadge from "@/components/DispositionBadge";
import { Badge, Title, card, ghost } from "@/components/ui";

export default function RecentCalls() {
  const [calls, setCalls] = useState<any[]>([]);
  useEffect(() => {
    const load = () => api("/api/agent/calls").then((r) => setCalls(r.calls)).catch(() => {});
    load();
    const t = setInterval(load, 10_000);
    window.addEventListener("calls-changed", load);
    return () => { clearInterval(t); window.removeEventListener("calls-changed", load); };
  }, []);
  return (
    <>
      <section className={`${card} mb-6`}>
        <h2 className="mb-3 text-sm font-semibold">Team</h2>
        <TeamStatus />
      </section>
      <Title>Recent Calls</Title>
      <ul className="flex flex-col gap-2">
        {calls.map((c) => {
          const other = c.direction === "outbound" ? c.toNumber : c.fromNumber;
          return (
            <li key={c._id} className={`${card} flex flex-wrap items-center gap-3 py-2`}>
              <span className="font-medium">{other}</span>
              <span className="text-xs text-muted">{c.direction} · {new Date(c.startedAt).toLocaleString()}</span>
              <Badge value={c.status} />
              {c.disposition && <DispositionBadge d={c.disposition} />}
              {c.note && <span className="rounded-full bg-warn/30 px-2 py-0.5 text-xs font-semibold text-fg ring-1 ring-warn/50">{c.note}</span>}
              <span className="ml-auto flex gap-2">
                {c.canWrapUp && (
                  <button className={ghost} onClick={() => window.dispatchEvent(new CustomEvent("open-disposition", { detail: c._id }))}>{c.disposition ? "Edit outcome" : "Add outcome"}</button>
                )}
                <Link href={`/agent/messages?to=${encodeURIComponent(other)}`} className={ghost} aria-label={`Message ${other}`}>
                  <ChatIcon className="h-4 w-4" />Message
                </Link>
                <button aria-label={`Call ${other}`} className="inline-flex items-center justify-center gap-2 rounded-xl bg-green-600 px-3 py-1.5 text-sm font-semibold text-white shadow-sm transition hover:bg-green-700 active:scale-[0.98]"
                  onClick={() => { window.dispatchEvent(new CustomEvent("call-number", { detail: other })); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
                  <PhoneIcon className="h-4 w-4" />Call
                </button>
              </span>
            </li>
          );
        })}
        {!calls.length && <li className="text-sm text-faint">No calls yet</li>}
      </ul>
    </>
  );
}
