import Link from "next/link";
import { Badge, FilterBar, Pager, Table, Title } from "@/components/ui";
import { requireRole } from "@/lib/auth";
import { agentList, calls as callsDb, recordings, userNames } from "@/lib/db";
import { parseFilters, type SP } from "@/lib/filters";
import { match } from "@/lib/query";
import { fmtDate, fmtDuration, fmtTime } from "@/lib/format";

const SIZE = 50;

export default async function Logs({ searchParams }: { searchParams: Promise<SP> }) {
  await requireRole("admin");
  const f = parseFilters(await searchParams);
  const filter = match(f, "startedAt", { search: true });
  const [agents, names, sums, calls] = await Promise.all([
    agentList(),
    userNames(),
    callsDb().aggregate<{ n: number; talk: number }>([{ $match: filter }, { $group: { _id: null, n: { $sum: 1 }, talk: { $sum: "$durationSeconds" } } }]).toArray(),
    callsDb().find(filter).sort({ startedAt: -1 }).skip((f.page - 1) * SIZE).limit(SIZE).toArray(),
  ]);
  const sum = sums[0] ?? { n: 0, talk: 0 };
  const withAudio = new Set(
    (await recordings().find({ callId: { $in: calls.map((c) => c._id) } }, { projection: { callId: 1 } }).toArray()).map((r) => r.callId),
  );
  return (
    <>
      <Title note={`Total talk time for this filter: ${fmtDuration(sum.talk)}`}>Call Logs</Title>
      <FilterBar f={f} agents={agents} show={["direction", "search"]} />
      <Table
        head={["Date", "Time", "Agent", "Direction", "From", "To", "Status", "Duration", "Hangup reason", "Recording"]}
        rows={calls.map((c) => [
          fmtDate(c.startedAt), fmtTime(c.startedAt), names.get(String(c.agentId)) ?? "—", c.direction, c.fromNumber, c.toNumber,
          <Badge key="s" value={c.status} />, fmtDuration(c.durationSeconds), c.hangupCause ?? "",
          withAudio.has(c._id) ? <Link key="r" className="text-accent-text underline" href={`/admin/recordings?call=${c._id}`}>Listen</Link> : "—",
        ])}
      />
      <Pager f={f} total={sum.n} size={SIZE} />
    </>
  );
}
