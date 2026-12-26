import Link from "next/link";
import { Badge, FilterBar, Pager, Table, Title, ghost } from "@/components/ui";
import { requireRole } from "@/lib/auth";
import { agentList, recordings, userNames } from "@/lib/db";
import { transferChains } from "@/lib/transfers";
import { parseFilters, type SP } from "@/lib/filters";
import { match } from "@/lib/query";
import { fmtDate, fmtDuration, fmtTime } from "@/lib/format";
import { retryRecording } from "../actions";

const SIZE = 25;

export default async function Recordings({ searchParams }: { searchParams: Promise<SP> }) {
  await requireRole("admin");
  const sp = await searchParams;
  const f = parseFilters(sp);
  const callId = typeof sp.call === "string" && /^[0-9a-f-]{36}$/i.test(sp.call) ? sp.call : "";
  const filter = callId ? { callId } : match(f, "startedAt", { search: true });
  const [agents, names, total, rows] = await Promise.all([
    agentList(),
    userNames(),
    recordings().countDocuments(filter),
    recordings().find(filter).sort({ startedAt: -1 }).skip(callId ? 0 : (f.page - 1) * SIZE).limit(SIZE).toArray(),
  ]);
  const chains = await transferChains([...new Set(rows.map((r) => r.callId))], names);
  return (
    <>
      <Title note="Audio files are saved in your MongoDB (GridFS)">Call Recordings</Title>
      {callId
        ? <p className="mb-3 text-sm"><Link className="text-accent-text underline" href="/admin/recordings">View all recordings</Link></p>
        : <FilterBar f={f} agents={agents} show={["direction", "search"]} />}
      <Table
        head={["Date", "Time", "Agent", "Direction", "From", "To", "Length", "Size", "Status", "Audio"]}
        rows={rows.map((r) => [
          fmtDate(r.startedAt), fmtTime(r.startedAt),
          chains.has(r.callId) ? <span key="ag" title="Call was transferred">{chains.get(r.callId)}<span className="ml-2 rounded-full bg-warn/30 px-2 py-0.5 text-xs font-semibold text-fg ring-1 ring-warn/50">Transferred</span></span> : names.get(String(r.agentId)) ?? "—", r.direction, r.fromNumber, r.toNumber,
          fmtDuration(r.durationSeconds), r.sizeBytes ? `${(r.sizeBytes / 1048576).toFixed(2)} MB` : "—",
          <span key="s" title={r.error ?? ""}><Badge value={r.status} /></span>,
          r.status === "saved" ? (
            <div key="a" className="flex items-center gap-2">
              <audio controls preload="none" src={`/api/recordings/${r._id}`} className="h-9 w-64" />
              <a className={ghost} href={`/api/recordings/${r._id}?download=1`}>Download</a>
            </div>
          ) : (
            <form key="a" action={retryRecording}><input type="hidden" name="id" value={String(r._id)} /><button className={ghost}>Retry save</button></form>
          ),
        ])}
      />
      {!callId && <Pager f={f} total={total} size={SIZE} />}
    </>
  );
}
