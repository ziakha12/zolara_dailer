"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/components/Softphone";
import { Title, button, card, input } from "@/components/ui";

type Msg = { _id: string; direction: string; fromNumber: string; toNumber: string; body: string; status: string; error: string | null; createdAt: string };

const key = (mine: string, other: string) => `${mine}|${other}`;

export default function Messages() {
  const [data, setData] = useState<{ messages: Msg[]; numbers: string[] }>({ messages: [], numbers: [] });
  const [active, setActive] = useState("");
  const [newTo, setNewTo] = useState("");
  const [from, setFrom] = useState("");
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  const load = useCallback(() => api("/api/agent/messages").then(setData).catch((e) => setError(e.message)), []);
  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  const threads = useMemo(() => {
    const map = new Map<string, Msg[]>();
    for (const m of data.messages) {
      const k = m.direction === "outbound" ? key(m.fromNumber, m.toNumber) : key(m.toNumber, m.fromNumber);
      map.set(k, [...(map.get(k) ?? []), m]);
    }
    return [...map].sort((a, b) => b[1].at(-1)!.createdAt.localeCompare(a[1].at(-1)!.createdAt));
  }, [data.messages]);

  // "Message" button in the recent calls list opens this page with ?to=<number>
  const [wanted, setWanted] = useState("");
  useEffect(() => {
    const to = new URLSearchParams(window.location.search).get("to");
    if (to) setWanted(to);
  }, []);
  useEffect(() => {
    if (!wanted || !data.numbers.length) return;
    const hit = threads.find(([k]) => k.split("|")[1] === wanted);
    if (hit) setActive(hit[0]); else setNewTo(wanted);
    setWanted("");
    window.history.replaceState(null, "", "/agent/messages");
  }, [wanted, data.numbers, threads]);

  const [mine, other] = active ? active.split("|") : [from || data.numbers[0] || "", newTo];
  const thread = threads.find(([k]) => k === active)?.[1] ?? [];

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setError(""); setSending(true);
    try {
      const to = other.replace(/[\s\-().]/g, "");
      await api("/api/agent/messages", "POST", { from: mine, to, text });
      setText(""); setActive(key(mine, to)); setNewTo("");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSending(false);
      load();
    }
  }

  return (
    <>
      <Title>Messages</Title>
      <div className="grid gap-3 lg:grid-cols-[240px_1fr]">
        <div className={`${card} flex max-h-[70vh] flex-col gap-1 overflow-y-auto p-2`}>
          <button className={button} onClick={() => setActive("")}>+ New message</button>
          {threads.map(([k, list]) => (
            <button key={k} onClick={() => setActive(k)} className={`rounded-lg p-2 text-left ${active === k ? "bg-accent-soft" : "hover:bg-surface-2"}`}>
              <p className="text-sm font-medium">{k.split("|")[1]}</p>
              <p className="truncate text-xs text-muted">{list.at(-1)!.body || "[media]"}</p>
              <p className="text-[10px] text-faint">via {k.split("|")[0]}</p>
            </button>
          ))}
        </div>
        <div className={`${card} flex max-h-[70vh] min-h-96 flex-col gap-3`}>
          {active ? <p className="border-b pb-2 font-medium">{other} <span className="text-xs text-faint">via {mine}</span></p> : (
            <div className="flex flex-wrap gap-2">
              <select value={mine} onChange={(e) => setFrom(e.target.value)} className={input}>
                {data.numbers.map((n) => <option key={n}>{n}</option>)}
              </select>
              <input value={newTo} onChange={(e) => setNewTo(e.target.value)} placeholder="To: +15551234567" className={input} />
            </div>
          )}
          <div className="flex flex-1 flex-col-reverse overflow-y-auto">
            <div className="flex flex-col gap-2">
              {thread.map((m) => (
                <div key={m._id} className={`max-w-[80%] rounded-xl px-3 py-2 text-sm ${m.direction === "outbound" ? "self-end bg-accent text-white" : "self-start bg-surface-2"}`}>
                  <p className="whitespace-pre-wrap break-words">{m.body || "[media]"}</p>
                  <p className="mt-1 text-[10px] opacity-60">{new Date(m.createdAt).toLocaleString()} · {m.status.replaceAll("_", " ")}</p>
                  {m.error && <p className="text-[10px]">{m.error}</p>}
                </div>
              ))}
            </div>
          </div>
          {error && <p className="text-sm text-bad-fg">{error}</p>}
          <form onSubmit={send} className="flex gap-2">
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={1600} placeholder="Type a message" className={`${input} flex-1`} />
            <button disabled={sending || !text.trim() || !other || !mine || !data.numbers.includes(mine)} className={button}>Send</button>
          </form>
        </div>
      </div>
    </>
  );
}
