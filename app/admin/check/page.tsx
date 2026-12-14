import { Badge, Table, Title, ghost } from "@/components/ui";
import { requireRole } from "@/lib/auth";
import { fmtDate, fmtTime } from "@/lib/format";
import { recentData, settingsChecks } from "@/lib/telnyx-check";

const mark = {
  ok: ["✓ OK", "bg-ok text-ok-fg"],
  warn: ["! Check", "bg-warn text-warn-fg"],
  fail: ["✕ Problem", "bg-bad text-bad-fg"],
} as const;

const when = (d: Date) => `${fmtDate(d)} ${fmtTime(d)}`;

export default async function TelnyxCheck() {
  await requireRole("admin");
  const [checks, data] = await Promise.all([settingsChecks(), recentData()]);
  const heading = "mb-2 mt-6 font-semibold";
  return (
    <>
      <Title note="Reads your Telnyx settings and shows what has reached this app. It does not change anything.">Telnyx Check</Title>
      <a href="/admin/check" className={`${ghost} mb-3 inline-block`}>Run checks again</a>
      <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
        {checks.map((c, i) => (
          <li key={i} className="flex flex-wrap items-start gap-3 px-3 py-2 text-sm">
            <span className={`w-20 shrink-0 rounded-full px-2 py-0.5 text-center text-xs font-medium ${mark[c.level][1]}`}>{mark[c.level][0]}</span>
            <span className="min-w-0 flex-1"><b className="font-medium">{c.name}</b><span className="block break-words text-muted">{c.detail}</span></span>
          </li>
        ))}
      </ul>

      <h2 className={heading}>Agents</h2>
      <p className="text-sm text-muted">
        {data.agents.map((a) => `${a.name}: ${a.online ? "online" : "offline"}`).join(" · ") || "No active agents"}
      </p>

      <h2 className={heading}>Last calls</h2>
      <Table head={["Time", "Direction", "From", "To", "Status", "End reason"]}
        rows={data.lastCalls.map((c) => [when(c.startedAt), c.direction, c.fromNumber, c.toNumber, <Badge key="s" value={c.status} />, c.hangupCause ?? "—"])} />

      <h2 className={heading}>Last recordings</h2>
      <Table head={["Call time", "Status", "Error"]} empty="No recording has been received from Telnyx yet"
        rows={data.recs.map((r) => [when(r.startedAt), <Badge key="s" value={r.status} />, r.error ?? "—"])} />

      <h2 className={heading}>Last webhooks from Telnyx ({data.eventCount} in total)</h2>
      <Table head={["Time", "Event", "Result"]} empty="Nothing received. Telnyx is not reaching this app, or the signature is rejected (check TELNYX_PUBLIC_KEY)"
        rows={data.events.map((e) => [when(e.receivedAt), e.eventType, e.error ? <span key="e" className="text-bad-fg">{e.error}</span> : e.processed ? "processed" : "pending"])} />
    </>
  );
}
