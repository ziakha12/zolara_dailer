"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { kindDot } from "./DispositionBadge";
import { api } from "./Softphone";
import { button, ghost, input } from "./ui";

type Option = { id: string; name: string; kind: string };
type Pending = { id: string; number: string; direction: string; seconds: number; current: { name: string; note: string } | null };
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/**
 * Call wrap-up: after a call the agent picks how it ended (or types their own) and can leave a note.
 * Opens by itself when an answered call ends, and from "Add outcome" in Recent calls. Skipping is allowed.
 */
export default function Disposition() {
  const [options, setOptions] = useState<Option[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [pick, setPick] = useState<string>(""); // option id, or "other"
  const [custom, setCustom] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const open = useRef(false);
  open.current = !!pending;

  const show = useCallback((r: { options: Option[]; pending: Pending | null }) => {
    if (!r.pending) return false;
    setOptions(r.options); setPending(r.pending); setPick(""); setCustom(""); setNote(r.pending.current?.note ?? ""); setError("");
    return true;
  }, []);

  useEffect(() => {
    let timers: ReturnType<typeof setTimeout>[] = [];
    /** the call-ended message from Telnyx can arrive a moment after the browser knows: look a few times */
    const check = (tries = 6) => {
      if (open.current) return;
      api("/api/agent/calls/disposition").then((r) => { if (!show(r) && tries > 1) timers.push(setTimeout(() => check(tries - 1), 1500)); }).catch(() => {});
    };
    const onCheck = () => check();
    const onOpen = (e: Event) => {
      const callId = (e as CustomEvent<string>).detail;
      api(`/api/agent/calls/disposition?callId=${encodeURIComponent(callId)}`).then(show).catch(() => {});
    };
    timers.push(setTimeout(() => check(1), 2500)); // a call that ended just before this page was opened
    window.addEventListener("wrap-up-check", onCheck);
    window.addEventListener("open-disposition", onOpen);
    return () => { timers.forEach(clearTimeout); window.removeEventListener("wrap-up-check", onCheck); window.removeEventListener("open-disposition", onOpen); };
  }, [show]);

  if (!pending) return null;
  const close = () => { setPending(null); window.dispatchEvent(new Event("calls-changed")); };
  async function save() {
    if (!pending || (!pick) || (pick === "other" && custom.trim().length < 2)) return;
    setSaving(true); setError("");
    try {
      await api("/api/agent/calls/disposition", "POST", { callId: pending.id, ...(pick === "other" ? { custom } : { dispositionId: pick }), note });
      close();
    } catch (e: any) { setError(e.message); } finally { setSaving(false); }
  }
  async function skip() {
    if (!pending) return;
    if (!pending.current) await api("/api/agent/calls/disposition", "POST", { callId: pending.id, skip: true }).catch(() => {});
    close();
  }
  const chip = (on: boolean) => `flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm font-medium transition active:scale-[0.98] ${on ? "border-accent bg-accent text-white shadow-sm ring-2 ring-accent/30" : "border-line bg-surface text-fg hover:bg-surface-2"}`;
  return (
    <section role="dialog" aria-label="Call wrap-up" className="fixed bottom-4 right-4 z-40 flex max-h-[calc(100vh-2rem)] w-[min(94vw,400px)] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl">
      <header className="border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold">How did this call go?</h2>
        <p className="mt-0.5 truncate text-xs text-muted">{pending.number} · {pending.direction} · {clock(pending.seconds)}{pending.current ? ` · now: ${pending.current.name}` : ""}</p>
      </header>
      <div className="flex-1 overflow-y-auto p-4">
        <div className="grid grid-cols-2 gap-2">
          {options.map((o) => (
            <button key={o.id} aria-pressed={pick === o.id} onClick={() => setPick(o.id)} className={chip(pick === o.id)}>
              <i className={`h-2 w-2 shrink-0 rounded-full ${kindDot[o.kind] ?? kindDot.neutral}`} /><span className="min-w-0 break-words">{o.name}</span>
            </button>
          ))}
          <button aria-pressed={pick === "other"} onClick={() => setPick("other")} className={chip(pick === "other")}>
            <i className={`h-2 w-2 shrink-0 rounded-full ${kindDot.custom}`} />Other…
          </button>
        </div>
        {pick === "other" && <input autoFocus value={custom} onChange={(e) => setCustom(e.target.value)} maxLength={40} placeholder="Type the outcome" aria-label="Other outcome" className={`${input} mt-3 w-full`} />}
        <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={3} placeholder="Note (optional)" aria-label="Note" className={`${input} mt-3 w-full resize-none`} />
        {error && <p role="alert" className="mt-2 text-sm text-bad">{error}</p>}
      </div>
      <footer className="flex gap-2 border-t border-line px-4 py-3">
        <button onClick={skip} className={`${ghost} flex-1`}>{pending.current ? "Close" : "Skip"}</button>
        <button onClick={save} disabled={saving || !pick || (pick === "other" && custom.trim().length < 2)} className={`${button} flex-1`}>{saving ? "Saving…" : "Save"}</button>
      </footer>
    </section>
  );
}
