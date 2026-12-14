import { FilterBar, Pager, Table, Title } from "@/components/ui";
import { requireRole } from "@/lib/auth";
import { activity, agentList, userNames, webhookEvents } from "@/lib/db";
import { parseFilters, type SP } from "@/lib/filters";
import { match } from "@/lib/query";
import { fmtDate, fmtTime } from "@/lib/format";

const SIZE = 50;

export default async function Activity({ searchParams }: { searchParams: Promise<SP> }) {
  await requireRole("admin");
  const f = parseFilters(await searchParams);
  const filter = match(f, "createdAt", { agentField: "userId" });
  const [agents, names, total, rows, errors] = await Promise.all([
    agentList(),
    userNames(),
    activity().countDocuments(filter),
    activity().find(filter).sort({ createdAt: -1, _id: -1 }).skip((f.page - 1) * SIZE).limit(SIZE).toArray(),
    webhookEvents().find({ processed: false, error: { $ne: null } }, { projection: { payload: 0 } }).sort({ receivedAt: -1 }).limit(20).toArray(),
  ]);
  return (
    <>
      <Title note="Logins, logouts, online/offline status and admin actions">Activity Logs</Title>
      <FilterBar f={f} agents={agents} />
      <Table head={["Date", "Time", "User", "Action", "Detail"]}
        rows={rows.map((r) => [fmtDate(r.createdAt), fmtTime(r.createdAt), names.get(String(r.userId)) ?? "—", r.action.replaceAll("_", " "), r.detail])} />
      <Pager f={f} total={total} size={SIZE} />
      <h2 className="mb-2 mt-6 font-semibold">Telnyx webhook errors</h2>
      <Table head={["Date", "Time", "Event", "Error"]} empty="No errors"
        rows={errors.map((e) => [fmtDate(e.receivedAt), fmtTime(e.receivedAt), e.eventType, e.error])} />
    </>
  );
}
