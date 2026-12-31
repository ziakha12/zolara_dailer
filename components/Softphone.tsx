"use client";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import Dialpad, { touch, useLongPress } from "./Dialpad";
import { BackspaceIcon, GridIcon, MicIcon, PauseIcon, PhoneIcon } from "./Icons";
import { button, card, ghost, input } from "./ui";

export async function api(url: string, method = "GET", body?: unknown) {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (res.status === 401) { window.location.href = "/login"; throw new Error("Logged out"); } // logged out from another device
  if (!res.ok) throw new Error(json.error || "Request failed");
  return json;
}

const END = ["hangup", "destroy", "purge"];

export default function Softphone({ numbers }: { numbers: string[] }) {
  const client = useRef<any>(null);
  const call = useRef<any>(null);
  const callRow = useRef<string | null>(null);
  const [status, setStatus] = useState<"offline" | "connecting" | "online">("offline");
  const [state, setState] = useState("");
  const [incoming, setIncoming] = useState(false);
  const [peer, setPeer] = useState("");
  const [to, setTo] = useState("");
  const [from, setFrom] = useState(numbers[0] ?? "");
  const [muted, setMuted] = useState(false);
  const [held, setHeld] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [dialing, setDialing] = useState(false);
  const [showKeys, setShowKeys] = useState(false);
  const [sent, setSent] = useState("");
  // call transfer
  type Colleague = { id: string; name: string; status: "free" | "busy" | "offline" };
  const [xferOpen, setXferOpen] = useState(false);
  const [colleagues, setColleagues] = useState<Colleague[]>([]);
  const [xfer, setXfer] = useState<{ state: string; to: string } | null>(null);
  const [xferMsg, setXferMsg] = useState("");
  type Contact = { id: string; name: string; number: string };
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [xferFrom, setXferFrom] = useState(""); // set on the colleague's screen: who sent them this call
  // call waiting: a second call while on one. "other" is the line on hold, "waiting" is a second call that is ringing.
  type Line = { peer: string; rowId: string | null; inbound: boolean; since: number | null };
  const other = useRef<any>(null);
  const waiting = useRef<any>(null);
  const lines = useRef<Map<string, Line>>(new Map());
  const [otherLine, setOtherLine] = useState<Line | null>(null);
  const [waitLine, setWaitLine] = useState<{ peer: string; from: string } | null>(null);
  const [merged, setMerged] = useState(false);
  const [lineMsg, setLineMsg] = useState("");
  const [merging, setMerging] = useState(false);
  const path = usePathname();
  const press = useLongPress();
  const audio = useRef<AudioContext | null>(null);
  const ringBuffer = useRef<Promise<AudioBuffer> | null>(null);
  const statusRef = useRef(status);
  statusRef.current = status;
  const busy = useRef(false);        // a connection attempt is in progress
  const blocked = useRef(false);     // microphone problem: only a manual retry helps
  const retry = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [notif, setNotif] = useState<"unsupported" | "default" | "granted" | "denied">("granted");
  const [notifNote, setNotifNote] = useState("");

  /** Reject an incoming call: hang up here, and tell the server so it stops ringing this agent for good */
  const rejectIncoming = () => {
    const x = call.current;
    const callId = x?.options?.customHeaders?.find((h: any) => h.name?.toLowerCase() === "x-call-id")?.value;
    console.info("[softphone v4]", new Date().toISOString().slice(11, 23), "REJECT pressed", String(x?.id).slice(0, 8), x?.state);
    if (x?.id) dismissed.current.add(x.id); // whatever the SDK says about this call from now on, it never rings again
    try { x?.hangup(); } catch { /* already over */ }
    clearCall();
    api("/api/agent/calls/decline", "POST", { callId }).catch(() => {});
  };
  async function openTransfer() {
    setXferMsg("");
    setXferOpen((v) => !v);
    try { const r = await api("/api/agent/calls/transfer"); setColleagues(r.colleagues); setContacts(r.contacts ?? []); } catch (e: any) { setXferMsg(e.message); }
  }
  const rowIdOf = (x: any): string | null => x?.options?.customHeaders?.find((h: any) => h.name?.toLowerCase() === "x-call-id")?.value ?? null;
  const lineOf = (x: any): Line => {
    const known = lines.current.get(x.id);
    if (known) return known;
    const hdr = (n: string) => x.options?.customHeaders?.find((h: any) => h.name?.toLowerCase() === n)?.value;
    const l: Line = { peer: hdr("x-caller") || x.options?.remoteCallerNumber || x.options?.destinationNumber || "Unknown", rowId: rowIdOf(x), inbound: x.direction === "inbound", since: null };
    lines.current.set(x.id, l);
    return l;
  };
  async function startTransfer(c: Colleague) {
    setXferMsg("");
    try { await api("/api/agent/calls/transfer", "POST", { toAgentId: c.id, callId: rowIdOf(call.current) }); setXfer({ state: "ringing", to: c.name }); setXferOpen(false); }
    catch (e: any) { setXferMsg(e.message); }
  }
  /** Blind transfer to a saved contact (an outside number): the caller keeps talking to the agent until that phone answers */
  async function startContactTransfer(c: Contact) {
    setXferMsg("");
    try { await api("/api/agent/calls/transfer", "POST", { contactId: c.id, callId: rowIdOf(call.current) }); setXfer({ state: "ringing", to: c.name }); setXferOpen(false); }
    catch (err: any) { setXferMsg(err.message); }
  }
  const cancelTransfer = () => api("/api/agent/calls/transfer", "DELETE").catch(() => {});
  const heartbeat = (presence: string) => api("/api/agent/status", "POST", { presence }).catch(() => {});

  const wasActive = useRef(false); // an answered call: when it ends the agent is asked how it went
  const dismissed = useRef<Set<string>>(new Set()); // calls that were rejected or ended: late events for them are ignored
  /** The line the agent was talking on ended while another line is on hold: that one becomes the active call */
  const promoteOther = () => {
    const x = other.current;
    other.current = null; setOtherLine(null);
    call.current = x;
    const l = lines.current.get(x.id);
    setPeer(l?.peer ?? ""); setHeld(false); setMuted(false); setMerged(false); setShowKeys(false); setSent(""); setXferOpen(false); setXfer(null); setXferMsg("");
    setSeconds(l?.since ? Math.floor((Date.now() - l.since) / 1000) : 0);
    try { x.unhold(); } catch { /* already active */ }
    setState("active");
    window.dispatchEvent(new Event("calls-changed"));
    window.dispatchEvent(new Event("wrap-up-check"));
  };
  const clearCall = () => {
    if (call.current) lines.current.delete(call.current.id);
    if (other.current) return promoteOther();
    call.current = null;
    setMerged(false); setLineMsg("");
    callRow.current = null;
    setState(""); setIncoming(false); setPeer(""); setMuted(false); setHeld(false); setSeconds(0); setShowKeys(false); setSent(""); setXferOpen(false); setXfer(null); setXferMsg(""); setXferFrom("");
    window.dispatchEvent(new Event("calls-changed"));
    if (wasActive.current) window.dispatchEvent(new Event("wrap-up-check"));
    wasActive.current = false;
  };

  const disconnect = useCallback(() => {
    client.current?.disconnect();
    client.current = null;
    call.current = null; other.current = null; waiting.current = null; lines.current.clear();
    setOtherLine(null); setWaitLine(null); setMerged(false);
    setStatus("offline"); setState(""); setIncoming(false);
    heartbeat("offline");
  }, []);

  async function connect() {
    if (busy.current) return;
    busy.current = true; blocked.current = false;
    setError(""); setStatus("connecting");
    audio.current ??= new AudioContext();
    audio.current.resume().catch(() => {});
    try {
      // ask for microphone permission up front
      (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop());
      const { token } = await api("/api/agent/token", "POST");
      const { TelnyxRTC } = await import("@telnyx/webrtc");
      const c: any = new TelnyxRTC({ login_token: token });
      c.remoteElement = "remote-audio";
      c.on("telnyx.ready", () => { setStatus("online"); setError(""); heartbeat("online"); });
      c.on("telnyx.error", (e: any) => setError(e?.error?.message || e?.message || "Telnyx error"));
      // The agent stays online. If the connection does not come back by itself, connect again.
      c.on("telnyx.socket.close", () => {
        if (client.current !== c) return;
        setStatus("connecting");
        if (retry.current) clearTimeout(retry.current);
        retry.current = setTimeout(revive, 8000);
      });
      c.on("telnyx.notification", (n: any) => {
        try { console.info("[softphone v4]", new Date().toISOString().slice(11, 23), n.type, n.call ? `${String(n.call.id).slice(0, 8)} ${n.call.direction} ${n.call.state}` : "", dismissed.current.size ? `dismissed=${dismissed.current.size}` : ""); } catch { /* logging only */ }
        if (n.type === "userMediaError") return setError("Microphone not found or permission denied");
        if (n.type !== "callUpdate" || !n.call) return;
        const x = n.call;
        if (dismissed.current.has(x.id)) { try { if (!END.includes(x.state)) x.hangup(); } catch { /* ignore */ } return; }
        if (END.includes(x.state)) dismissed.current.add(x.id);
        const isFg = call.current?.id === x.id, isOther = other.current?.id === x.id, isWait = waiting.current?.id === x.id;
        if (END.includes(x.state)) {
          if (isWait) { waiting.current = null; setWaitLine(null); lines.current.delete(x.id); }
          else if (isOther) {
            // the caller on hold hung up, or this line was dropped by a merge
            other.current = null; setOtherLine(null); lines.current.delete(x.id);
            window.dispatchEvent(new Event("calls-changed")); window.dispatchEvent(new Event("wrap-up-check"));
          } else if (isFg) clearCall();
          return;
        }
        if (call.current && !isFg) {
          if (isOther || isWait) return; // state changes of the lines in the background
          if (x.state === "ringing" && x.direction === "inbound") {
            // call waiting: only while the agent is talking on exactly one call
            if ((call.current.state === "active" || call.current.state === "held") && !other.current && !waiting.current) {
              waiting.current = x;
              const l = lineOf(x);
              setWaitLine({ peer: l.peer, from: x.options?.customHeaders?.find((h: any) => h.name?.toLowerCase() === "x-transfer")?.value || "" });
            } else { dismissed.current.add(x.id); x.hangup(); api("/api/agent/calls/decline", "POST", { callId: rowIdOf(x) }).catch(() => {}); }
          }
          return;
        }
        call.current = x;
        if (x.state === "active") { wasActive.current = true; const l = lineOf(x); if (!l.since) { l.since = Date.now(); setSeconds(0); } }
        setState(x.state);
        const isIncoming = x.direction === "inbound" && x.state === "ringing";
        setIncoming(isIncoming);
        if (isIncoming) {
          setPeer(lineOf(x).peer);
          setXferFrom(x.options?.customHeaders?.find((h: any) => h.name?.toLowerCase() === "x-transfer")?.value || "");
        }
      });
      client.current = c;
      c.connect();
    } catch (e: any) {
      const mic = ["NotAllowedError", "NotFoundError", "NotReadableError"].includes(e.name) || /getUserMedia/.test(e.message);
      blocked.current = mic;
      setError(e.name === "NotAllowedError" ? "Please allow microphone access" : mic ? "Microphone not available. Use HTTPS and check the browser's microphone permission." : e.message);
      setStatus("offline");
      if (!mic) retry.current = setTimeout(revive, 10_000);
    } finally {
      busy.current = false;
    }
  }

  /** Connect again when the connection was lost (tab switch, sleep, network change) */
  function revive() {
    if (blocked.current || busy.current || call.current || statusRef.current === "online") return;
    try { client.current?.disconnect(); } catch { /* already closed */ }
    client.current = null;
    connect();
  }

  function b64(key: string) {
    const raw = atob((key + "=".repeat((4 - (key.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
  }

  /** Register this browser for call and message alerts that work outside the dialer tab */
  async function subscribePush() {
    try {
      const { publicKey } = await api("/api/agent/push");
      if (!publicKey) return setNotifNote("Alerts outside this tab are not set up yet. Ask your admin.");
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(publicKey) }));
      await api("/api/agent/push", "POST", sub.toJSON());
      setNotifNote("");
    } catch (e: any) {
      setNotifNote(`Could not turn on alerts: ${e.message}`);
    }
  }

  async function enableNotifications() {
    const perm = await Notification.requestPermission();
    setNotif(perm);
    if (perm === "granted") subscribePush();
  }

  // go online automatically when the agent opens the app
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    connect();
    // browsers keep sound muted until the first tap or click, so unlock it then
    const unlock = () => audio.current?.resume().catch(() => {});
    window.addEventListener("pointerdown", unlock, { once: true });
    // coming back to the tab, or the network returning, must never leave the agent offline
    const check = () => { if (document.visibilityState === "visible") revive(); };
    window.addEventListener("online", revive);
    document.addEventListener("visibilitychange", check);
    const watchdog = setInterval(revive, 15_000);
    // alerts outside the tab
    if (!("Notification" in window) || !("serviceWorker" in navigator) || !("PushManager" in window)) setNotif("unsupported");
    else {
      setNotif(Notification.permission);
      if (Notification.permission === "granted") subscribePush();
    }
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("online", revive);
      document.removeEventListener("visibilitychange", check);
      clearInterval(watchdog);
      if (retry.current) clearTimeout(retry.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (status !== "online") return;
    const t = setInterval(() => heartbeat("online"), 30_000);
    return () => clearInterval(t);
  }, [status]);

  useEffect(() => {
    if (state !== "active" && state !== "held") return;
    const t = setInterval(() => {
      const since = call.current ? lines.current.get(call.current.id)?.since : null;
      setSeconds((s) => (since ? Math.max(0, Math.floor((Date.now() - since) / 1000)) : s + 1));
    }, 1000);
    return () => clearInterval(t);
  }, [state]);

  // while a transfer is ringing, watch how it goes. When the colleague answers, Telnyx ends this agent's call by itself.
  useEffect(() => {
    if (!xfer || xfer.state !== "ringing") return;
    const t = setInterval(async () => {
      try {
        const r = await api("/api/agent/calls/transfer");
        if (r.transfer?.state === "failed") {
          setXferMsg(r.transfer.reason === "cancelled" ? "" : `${r.transfer.to} did not take the call. You are still connected.`);
          setXfer(null);
        } else if (!r.transfer && !r.onCall) setXfer(null);
      } catch { /* try again */ }
    }, 1500);
    return () => clearInterval(t);
  }, [xfer]);

  // incoming call: ringtone (a soft chime, /ring.mp3), vibration and a flashing tab title
  const ringing = incoming || !!waitLine;
  useEffect(() => {
    if (!ringing) return;
    const title = document.title;
    let flash = false, stopped = false, source: AudioBufferSourceNode | null = null;
    const ctx = audio.current;
    if (ctx) {
      ctx.resume().catch(() => {});
      (ringBuffer.current ??= fetch("/ring.mp3").then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)))
        .then((buffer) => {
          if (stopped) return;
          const gain = ctx.createGain(); gain.gain.value = 0.9;
          source = ctx.createBufferSource(); source.buffer = buffer; source.loop = true;
          source.connect(gain).connect(ctx.destination); source.start();
        })
        .catch(() => { ringBuffer.current = null; });
    }
    const buzz = () => navigator.vibrate?.([400, 200, 400]);
    const blink = () => { flash = !flash; document.title = flash ? "📞 Incoming call" : title; };
    buzz();
    const t1 = setInterval(buzz, 2000), t2 = setInterval(blink, 700);
    return () => { stopped = true; try { source?.stop(); } catch { /* already stopped */ } clearInterval(t1); clearInterval(t2); document.title = title; navigator.vibrate?.(0); };
  }, [ringing]);

  // Notification with Accept / Reject buttons, so a call is noticed (and can be answered) from another tab, app or a minimized browser.
  // Only shown when this tab is not in front: otherwise the dialog in the page is enough.
  useEffect(() => {
    const ringPeer = incoming ? peer : waitLine?.peer;
    if (!ringing || !ringPeer || typeof Notification === "undefined" || Notification.permission !== "granted" || !("serviceWorker" in navigator)) return;
    if (document.visibilityState === "visible" && document.hasFocus()) return;
    let gone = false;
    navigator.serviceWorker.ready.then(async (reg) => {
      if (gone) return;
      const open = await reg.getNotifications({ tag: "call" });
      if (open.some((n) => n.data?.kind === "incoming")) return; // the push message already showed it
      await reg.showNotification("Incoming call", {
        body: ringPeer, tag: "call", requireInteraction: true, data: { kind: "incoming", url: "/agent" },
        actions: [{ action: "accept", title: "Accept" }, { action: "reject", title: "Reject" }],
      } as NotificationOptions);
    }).catch(() => { /* some browsers do not allow this */ });
    return () => {
      gone = true;
      navigator.serviceWorker.ready
        .then((reg) => reg.getNotifications({ tag: "call" }))
        .then((list) => list.filter((n) => n.data?.kind === "incoming").forEach((n) => n.close()))
        .catch(() => {});
    };
  }, [ringing, incoming, peer, waitLine]);

  // the Accept / Reject buttons of the notification are handled by the service worker, which tells this page
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type !== "call-action") return;
      if (waiting.current) { if (e.data.action === "accept") act.current.holdAccept(); else if (e.data.action === "reject") act.current.declineWaiting(); return; }
      const x = call.current;
      if (!x || x.direction !== "inbound" || x.state !== "ringing") return;
      if (e.data.action === "accept") x.answer(); else if (e.data.action === "reject") rejectIncoming();
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    const fill = (e: Event) => setTo((e as CustomEvent<string>).detail);
    // "Call" button in the recent calls list: dial that number straight away
    const direct = (e: Event) => dialRef.current((e as CustomEvent<string>).detail);
    window.addEventListener("dial-number", fill);
    window.addEventListener("call-number", direct);
    return () => {
      window.removeEventListener("dial-number", fill);
      window.removeEventListener("call-number", direct);
      disconnect();
    };
  }, [disconnect]);

  async function dial(number?: string) {
    if (dialing || call.current) return;
    if (number !== undefined) {
      if (statusRef.current !== "online") return setError("Not connected yet. Wait a moment, or press Reconnect.");
      if (!from) return setError("No number is assigned to you, so you cannot call.");
      setTo(number);
    }
    setError(""); setDialing(true);
    try {
      const row = await api("/api/agent/calls", "POST", { from, to: number ?? to });
      callRow.current = row.id;
      setPeer(row.to);
      try {
        call.current = client.current.newCall({
          destinationNumber: row.to,
          callerNumber: row.from,
          audio: true,
          clientState: btoa(row.id),
          customHeaders: [{ name: "X-Call-Id", value: row.id }],
        });
        setState("requesting");
      } catch (e) {
        await api("/api/agent/calls", "PATCH", { id: row.id });
        throw e;
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setDialing(false);
    }
  }

  function onKey(k: string) {
    if (state) {
      if (state === "active") { call.current?.dtmf(k); setSent((v) => (v + k).slice(-20)); }
    } else setTo((v) => v + k);
  }

  /** Call waiting: put the current call on hold and answer the second one */
  function holdAccept() {
    const x = waiting.current, cur = call.current;
    if (!x || !cur) return;
    try { if (cur.state !== "held") cur.hold(); } catch { /* ignore */ }
    other.current = cur; setOtherLine(lines.current.get(cur.id) ?? null);
    waiting.current = null; setWaitLine(null);
    call.current = x; const l = lineOf(x); l.since = Date.now();
    setPeer(l.peer); setHeld(false); setMuted(false); setMerged(false); setShowKeys(false); setSent(""); setXferOpen(false); setXfer(null); setXferMsg(""); setSeconds(0); setLineMsg("");
    setState("active"); wasActive.current = true;
    x.answer();
  }
  function declineWaiting() {
    const x = waiting.current;
    if (!x) return;
    dismissed.current.add(x.id);
    waiting.current = null; setWaitLine(null);
    try { x.hangup(); } catch { /* already over */ }
    api("/api/agent/calls/decline", "POST", { callId: rowIdOf(x) }).catch(() => {});
  }
  /** Switch lines: the call on hold becomes the active one */
  function swap() {
    const a = call.current, b = other.current;
    if (!a || !b) return;
    try { if (a.state !== "held") a.hold(); b.unhold(); } catch { /* ignore */ }
    call.current = b; other.current = a;
    const lb = lines.current.get(b.id), la = lines.current.get(a.id) ?? null;
    setOtherLine(la); setPeer(lb?.peer ?? ""); setHeld(false); setMuted(false); setShowKeys(false); setSent(""); setXferOpen(false);
    setSeconds(lb?.since ? Math.floor((Date.now() - lb.since) / 1000) : 0); setState("active"); setLineMsg("");
  }
  /** Put the two callers and the agent into one conference */
  async function mergeLines() {
    const a = call.current;
    if (!a || !other.current || merging) return;
    setMerging(true); setLineMsg("");
    try {
      if (a.state === "held") { a.unhold(); setHeld(false); }
      await api("/api/agent/calls/merge", "POST", { callId: rowIdOf(a) });
      setMerged(true);
      setPeer((v) => `${v} + ${lines.current.get(other.current?.id)?.peer ?? otherLine?.peer ?? ""}`);
    } catch (e: any) { setLineMsg(e.message); } finally { setMerging(false); }
  }
  const act = useRef({ holdAccept, declineWaiting });
  act.current = { holdAccept, declineWaiting };
  const dialRef = useRef(dial);
  dialRef.current = dial;
  const erase = () => setTo((v) => v.slice(0, -1));
  const inCall = state === "active" || state === "held";
  const clock = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  const round = `${touch} flex h-[72px] w-[72px] items-center justify-center rounded-full text-white shadow-md transition active:scale-90 disabled:opacity-40 disabled:active:scale-100`;
  const toggle = (on: boolean) => `${touch} flex h-16 w-16 flex-col items-center justify-center gap-1 rounded-full text-[10px] font-medium transition active:scale-90 ${on ? "bg-accent text-white" : "bg-surface-2 text-fg"}`;

  // on mobile, hide the dialpad on other pages (always visible during a call)
  const hidden = path !== "/agent" && !state ? "hidden md:flex" : "flex";

  return (
    <section className={`${card} ${hidden} mx-auto w-full max-w-sm flex-col gap-4 rounded-3xl p-5 shadow-sm`}>
      <audio id="remote-audio" autoPlay />
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-2 text-sm font-medium capitalize">
          <span className={`h-2.5 w-2.5 rounded-full ${status === "online" ? "bg-green-500" : status === "connecting" ? "bg-amber-400" : "bg-faint"}`} />
          {status}
        </span>
        {status === "offline" && <button onClick={connect} className={button}>Reconnect</button>}
      </div>
      {error && <p className="rounded-lg bg-bad p-2 text-sm text-bad-fg">{error}</p>}
      {notif === "default" && (
        <div className="rounded-lg bg-warn p-2 text-sm text-warn-fg">
          Turn on notifications to be alerted for calls and messages, even when this tab is in the background.
          <button onClick={enableNotifications} className={`${button} mt-2 w-full`}>Enable notifications</button>
        </div>
      )}
      {notif === "denied" && <p className="rounded-lg bg-warn p-2 text-sm text-warn-fg">Notifications are blocked. Click the lock icon in the address bar and allow them, then reload.</p>}
      {notifNote && <p className="rounded-lg bg-warn p-2 text-sm text-warn-fg">{notifNote}</p>}

      {state ? (
        <div className="py-3 text-center">
          <p className="break-all text-2xl font-semibold">{peer}</p>
          <p className="mt-1 tabular-nums text-muted">
            {incoming ? "Incoming call..." : inCall ? (held ? `On hold · ${clock}` : clock) : "Calling..."}
          </p>
          <p className="mt-1 h-5 break-all font-mono text-sm text-muted">{sent}</p>
          <p className="text-xs text-faint">Calls are recorded</p>
        </div>
      ) : (
        <>
          <label className="flex items-center justify-center gap-2 text-xs text-muted">Caller ID
            <select value={from} onChange={(e) => setFrom(e.target.value)} className={`${input} rounded-full py-1.5`}>
              {numbers.map((n) => <option key={n}>{n}</option>)}
              {!numbers.length && <option value="">No number assigned</option>}
            </select>
          </label>
          {/* inputMode none: no mobile keyboard; paste and physical keyboards still work */}
          <input
            value={to} inputMode="none" aria-label="Number" placeholder="Enter a number"
            onChange={(e) => setTo(e.target.value.replace(/[^\d+*#]/g, ""))}
            onKeyDown={(e) => e.key === "Enter" && status === "online" && to && dial()}
            className={`h-12 w-full min-w-0 bg-transparent text-center font-light tracking-wide placeholder:text-base placeholder:text-faint focus:outline-none ${to.length > 14 ? "text-2xl" : "text-3xl"}`}
          />
        </>
      )}

      {(!state || (showKeys && inCall)) && (
        <Dialpad onKey={onKey} onPlus={state ? undefined : () => setTo((v) => (v ? v : "+"))} />
      )}

      {waitLine && !incoming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm">
          <div role="alertdialog" aria-modal="true" aria-label="Second incoming call" className="w-full max-w-sm rounded-3xl border border-line bg-surface p-6 text-center text-fg shadow-2xl">
            <span className="mx-auto flex h-16 w-16 animate-pulse items-center justify-center rounded-full bg-ok text-ok-fg ring-8 ring-ok/40"><PhoneIcon className="h-7 w-7" /></span>
            <p className="mt-4 text-xs font-semibold uppercase tracking-widest text-muted">Another call is waiting</p>
            <p className="mt-1 break-all text-3xl font-bold tracking-tight">{waitLine.peer}</p>
            {waitLine.from && <p className="mt-2 text-sm font-medium text-muted">Transferred by {waitLine.from}</p>}
            <p className="mt-2 text-sm text-muted">You are on a call with {peer}</p>
            <div className="mt-6 grid grid-cols-2 gap-3">
              <button aria-label="Decline" onClick={declineWaiting} className={`${touch} inline-flex items-center justify-center gap-2 rounded-2xl bg-red-600 py-3 font-semibold text-white shadow-sm transition hover:bg-red-700 active:scale-95`}>
                <PhoneIcon className="h-5 w-5 rotate-[135deg]" />Decline
              </button>
              <button aria-label="Hold and accept" onClick={holdAccept} className={`${touch} inline-flex items-center justify-center gap-2 rounded-2xl bg-green-600 px-2 py-3 font-semibold text-white shadow-sm transition hover:bg-green-700 active:scale-95`}>
                <PauseIcon className="h-5 w-5" />Hold &amp; Accept
              </button>
            </div>
          </div>
        </div>
      )}
      {incoming ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm">
          <div role="alertdialog" aria-modal="true" aria-label="Incoming call" className="w-full max-w-sm rounded-3xl border border-line bg-surface p-6 text-center text-fg shadow-2xl">
            <span className="mx-auto flex h-16 w-16 animate-pulse items-center justify-center rounded-full bg-ok text-ok-fg ring-8 ring-ok/40"><PhoneIcon className="h-7 w-7" /></span>
            <p className="mt-4 text-xs font-semibold uppercase tracking-widest text-muted">Incoming call</p>
            <p className="mt-1 break-all text-3xl font-bold tracking-tight">{peer}</p>
            {xferFrom && <p className="mt-2 text-sm font-medium text-muted">Transferred by {xferFrom}</p>}
            <div className="mt-6 grid grid-cols-2 gap-3">
              <button aria-label="Reject" onClick={rejectIncoming} className={`${touch} inline-flex items-center justify-center gap-2 rounded-2xl bg-red-600 py-3 font-semibold text-white shadow-sm transition hover:bg-red-700 active:scale-95`}>
                <PhoneIcon className="h-5 w-5 rotate-[135deg]" />Reject
              </button>
              <button aria-label="Answer" onClick={() => call.current?.answer()} className={`${touch} inline-flex items-center justify-center gap-2 rounded-2xl bg-green-600 py-3 font-semibold text-white shadow-sm transition hover:bg-green-700 active:scale-95`}>
                <PhoneIcon className="h-5 w-5" />Accept
              </button>
            </div>
          </div>
        </div>
      ) : state ? (
        <>
          {otherLine && !merged && (
            <div role="group" aria-label="Line on hold" className="flex items-center gap-2 rounded-2xl border border-line bg-surface-2 px-3 py-2.5 text-sm">
              <span className="rounded-full bg-warn/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider">On hold</span>
              <span className="min-w-0 flex-1 truncate font-medium">{otherLine.peer}</span>
              <button onClick={swap} className="rounded-full bg-accent px-3 py-1 text-xs font-semibold text-white">Switch</button>
              <button aria-label="End held call" onClick={() => other.current?.hangup()} className="rounded-full bg-surface px-3 py-1 text-xs font-semibold text-bad-fg">End</button>
            </div>
          )}
          {merged && <p role="status" className="rounded-2xl bg-ok/15 px-4 py-2 text-center text-sm font-medium text-fg">Conference: both callers are on this call</p>}
          {lineMsg && <p role="status" className="rounded-2xl bg-bad/15 px-4 py-2 text-center text-sm text-fg">{lineMsg}</p>}
          {xfer && (
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-warn/20 px-4 py-3 text-sm text-fg">
              <span className="font-medium">Ringing {xfer.to}…</span>
              <button onClick={() => { cancelTransfer(); setXfer(null); }} className="rounded-full bg-surface px-3 py-1 text-xs font-semibold">Cancel</button>
            </div>
          )}
          {xferMsg && <p role="status" className="rounded-2xl bg-bad/15 px-4 py-2 text-center text-sm text-fg">{xferMsg}</p>}
          {xferOpen && inCall && !xfer && (
            <div className="rounded-2xl border border-line bg-surface-2 p-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-muted">Transfer to</p>
              <ul className="flex max-h-56 flex-col gap-1.5 overflow-y-auto">
                {colleagues.map((c) => (
                  <li key={c.id}>
                    <button disabled={c.status !== "free"} onClick={() => startTransfer(c)} className="flex w-full items-center gap-3 rounded-xl bg-surface px-3 py-2.5 text-left text-sm disabled:opacity-50">
                      <i className={`h-2 w-2 rounded-full ${c.status === "free" ? "bg-ok" : c.status === "busy" ? "bg-bad" : "bg-faint"}`} />
                      <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
                      <span className="text-xs text-muted">{c.status === "free" ? "Free" : c.status === "busy" ? "On a call" : "Offline"}</span>
                    </button>
                  </li>
                ))}
                {!colleagues.length && <li className="py-2 text-center text-sm text-faint">No colleagues yet</li>}
              </ul>
              {contacts.length > 0 && (
                <>
                  <p className="mb-2 mt-3 border-t border-line pt-3 text-xs font-semibold uppercase tracking-widest text-muted">Saved numbers</p>
                  <ul className="flex max-h-48 flex-col gap-1.5 overflow-y-auto">
                    {contacts.map((c) => (
                      <li key={c.id}>
                        <button onClick={() => startContactTransfer(c)} className="flex w-full items-center gap-3 rounded-xl bg-surface px-3 py-2.5 text-left text-sm">
                          <PhoneIcon className="h-4 w-4 text-muted" />
                          <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
                          <span className="text-xs text-muted">{c.number}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1.5 text-xs text-faint">The caller stays with you until that phone answers, then you leave the call.</p>
                </>
              )}
            </div>
          )}
          <div className="flex justify-center gap-5">
            <button aria-pressed={muted} onClick={() => { muted ? call.current?.unmuteAudio() : call.current?.muteAudio(); setMuted(!muted); }} className={toggle(muted)}>
              <MicIcon off={muted} className="h-5 w-5" />Mute
            </button>
            <button aria-pressed={showKeys} disabled={!inCall} onClick={() => setShowKeys(!showKeys)} className={`${toggle(showKeys)} disabled:opacity-40`}>
              <GridIcon className="h-5 w-5" />Keypad
            </button>
            <button aria-pressed={held} disabled={!inCall} onClick={() => { held ? call.current?.unhold() : call.current?.hold(); setHeld(!held); }} className={`${toggle(held)} disabled:opacity-40`}>
              <PauseIcon className="h-5 w-5" />Hold
            </button>
            <button aria-pressed={xferOpen || !!xfer} disabled={!inCall || !!xfer || merged} onClick={openTransfer} className={`${toggle(xferOpen || !!xfer)} disabled:opacity-40`}>
              <PhoneIcon className="h-5 w-5" />Transfer
            </button>
            {otherLine && !merged && (
              <button aria-label="Merge calls" disabled={!inCall || merging || !otherLine.inbound || !(lines.current.get(call.current?.id)?.inbound)} onClick={mergeLines} className={`${toggle(false)} disabled:opacity-40`}>
                <GridIcon className="h-5 w-5" />Merge
              </button>
            )}
          </div>
          <div className="flex justify-center">
            <button aria-label="Hang up" onClick={() => call.current?.hangup()} className={`${round} bg-red-600`}><PhoneIcon className="h-8 w-8 rotate-[135deg]" /></button>
          </div>
        </>
      ) : (
        <div className="grid grid-cols-3 items-center justify-items-center">
          <span />
          <button aria-label="Call" onClick={() => dial()} disabled={status !== "online" || !to || !from || dialing} className={`${round} bg-green-600`}>
            <PhoneIcon className="h-8 w-8" />
          </button>
          {to ? (
            <button aria-label="Delete" {...press(erase, () => setTo(""))} className={`${touch} flex h-14 w-14 items-center justify-center rounded-full text-muted active:scale-90 active:bg-surface-2`}>
              <BackspaceIcon className="h-7 w-7" />
            </button>
          ) : <span />}
        </div>
      )}
    </section>
  );
}
