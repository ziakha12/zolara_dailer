import { Badge, FilterBar, Pager, Table, Title } from "@/components/ui";
import { requireRole } from "@/lib/auth";
import { agentList, messages, userNames } from "@/lib/db";
import { parseFilters, type SP } from "@/lib/filters";
import { match } from "@/lib/query";
import { fmtDate, fmtTime } from "@/lib/format";

const SIZE = 50;

export default async function Messages({ searchParams }: { searchParams: Promise<SP> }) {
  await requireRole("admin");
  const f = parseFilters(await searchParams);
  const filter = match(f, "createdAt", { search: true });
  const [agents, names, total, rows] = await Promise.all([
    agentList(),
    userNames(),
    messages().countDocuments(filter),
    messages().find(filter).sort({ createdAt: -1 }).skip((f.page - 1) * SIZE).limit(SIZE).toArray(),
  ]);
  return (
    <>
      <Title>Message Logs</Title>
      <FilterBar f={f} agents={agents} show={["direction", "search"]} />
      <Table
        head={["Date", "Time", "Agent", "Direction", "From", "To", "Message", "Status"]}
        rows={rows.map((r) => [
          fmtDate(r.createdAt), fmtTime(r.createdAt), names.get(String(r.agentId)) ?? "—", r.direction, r.fromNumber, r.toNumber,
          <div key="m" className="min-w-64 max-w-md whitespace-pre-wrap break-words">{r.body || (r.media.length ? "[media]" : "")}</div>,
          <span key="s" title={r.error ?? ""}><Badge value={r.status} /></span>,
        ])}
      />
      <Pager f={f} total={total} size={SIZE} />
    </>
  );
}
