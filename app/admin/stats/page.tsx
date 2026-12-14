import Link from "next/link";
import { ArrowInIcon, ArrowOutIcon, CheckCircleIcon, ClockIcon, PhoneIcon } from "@/components/Icons";
import { BarChart, Donut, Kpi, Leaderboard, Mini, Panel } from "@/components/dashboard";
import { Avatar, Badge, FilterBar, SectionTitle, Table, Title } from "@/components/ui";
import { requireRole } from "@/lib/auth";
import { agentList, calls, messages, users } from "@/lib/db";
import { isOnline } from "@/lib/presence";
import { pageLink, parseFilters, type SP } from "@/lib/filters";
import { match } from "@/lib/query";
import { fmtDuration, TZ } from "@/lib/format";

const count = (cond: object) => ({ $sum: { $cond: [cond, 1, 0] } });
const answered = { $ne: ["$answeredAt", null] };

const METRICS = {
  total: { $sum: 1 },
  outbound: count({ $eq: ["$direction", "outbound"] }),
  inbound: count({ $eq: ["$direction", "inbound"] }),
  answered: count(answered),
  unanswered: count({ $and: [{ $eq: ["$answeredAt", null] }, { $ne: ["$endedAt", null] }] }),
  missed: count({ $eq: ["$status", "missed"] }),
  talk: { $sum: "$durationSeconds" },
  average: { $avg: { $cond: [answered, "$durationSeconds", null] } },
};

type Metrics = { total: number; outbound: number; inbound: number; answered: number; unanswered: number; missed: number; talk: number; average: number | null };
const ZERO: Metrics = { total: 0, outbound: 0, inbound: 0, answered: 0, unanswered: 0, missed: 0, talk: 0, average: 0 };

const group = (filter: object, by: unknown) =>
  calls().aggregate<Metrics & { _id: unknown }>([{ $match: filter }, { $group: { _id: by, ...METRICS } }]).toArray();

const rate = (a: number, t: number) => (t ? `${Math.round((a / t) * 100)}%` : "—");

export default async function Stats({ searchParams }: { searchParams: Promise<SP> }) {
  await requireRole("admin");
  const f = parseFilters(await searchParams);
  const filter = match(f, "startedAt");
  const format = f.group === "day" ? "%Y-%m-%d" : "%Y-%m";
  const [agents, totals, byAgent, byPeriod, smsRows, recent, live] = await Promise.all([
    agentList(),
    group(filter, null),
    group(filter, "$agentId"),
    group(filter, { $dateToString: { format, date: "$startedAt", timezone: TZ } }),
    messages().aggregate<{ _id: { agent: unknown; direction: string }; n: number }>([
      { $match: match(f, "createdAt") },
      { $group: { _id: { agent: "$agentId", direction: "$direction" }, n: { $sum: 1 } } },
    ]).toArray(),
    calls().find(filter).sort({ startedAt: -1 }).limit(8).toArray(),
    users().find({ role: "agent", active: true }, { projection: { name: 1, presence: 1 } }).sort({ name: 1 }).toArray(),
  ]);
  const total = totals[0] ?? ZERO;
  const periods = byPeriod.map((p) => ({ ...p, period: String(p._id) })).sort((a, b) => b.period.localeCompare(a.period));
  const sms = { sent: 0, received: 0 };
  const smsBy = new Map<string, number>();
  for (const r of smsRows) {
    sms[r._id.direction === "outbound" ? "sent" : "received"] += r.n;
    const id = r._id.agent ? String(r._id.agent) : "";
    smsBy.set(id, (smsBy.get(id) ?? 0) + r.n);
  }
  const names = new Map(agents.map((a) => [a.id, a.name]));
  const calledBy = new Map<string, Metrics>(byAgent.map((r) => [r._id ? String(r._id) : "", r]));
  // include agents who only sent or received SMS
  const perAgent = [...new Set([...calledBy.keys(), ...smsBy.keys()])]
    .map((id) => ({ ...(calledBy.get(id) ?? ZERO), agentId: id, name: names.get(id) ?? "Not answered by anyone" }))
    .sort((a, b) => b.talk - a.talk);
  const peak = Math.max(1, ...periods.map((p) => p.total));
  const bars = [...periods].reverse().slice(-40).map((p) => ({ label: p.period, a: p.outbound, b: p.inbound }));
  const noAnswer = Math.max(0, total.unanswered - total.missed);
  const answerRate = rate(total.answered, total.answered + total.unanswered);
  const onlineNow = live.filter(isOnline).length;
  const icon = "h-5 w-5";
  return (
    <>
      <Title note={`Days and months are based on ${TZ}`}>Dashboard</Title>
      <FilterBar f={f} agents={agents} show={["direction", "group"]} />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label="Total calls" value={total.total} icon={<PhoneIcon className={icon} />}
          hint={`${total.outbound} outbound · ${total.inbound} inbound`} />
        <Kpi label="Answer rate" value={answerRate} tone="teal" icon={<CheckCircleIcon className={icon} />}
          hint={`${total.answered} answered · ${total.unanswered} not answered`} />
        <Kpi label="Total talk time" value={fmtDuration(total.talk)} tone="amber" icon={<ClockIcon className={icon} />}
          hint={`Average ${fmtDuration(total.average ?? 0)} per answered call`} />
        <Kpi label="Missed calls" value={total.missed} tone="rose" icon={<ArrowInIcon className={icon} />}
          hint={`${sms.sent} SMS sent · ${sms.received} received`} />
      </div>
      {f.direction && <p className="mt-3 text-xs text-muted">The direction filter also applies to SMS.</p>}

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Panel title="Calls over time" note={f.group === "day" ? "Per day" : "Per month"} className="xl:col-span-2">
          <BarChart data={bars} aName="Outbound" bName="Inbound" />
        </Panel>
        <Panel title="Call outcomes">
          <Donut caption="answered" center={answerRate} slices={[
            { label: "Answered", value: total.answered, color: "stroke-chart-1", dot: "bg-chart-1" },
            { label: "Missed (inbound)", value: total.missed, color: "stroke-chart-3", dot: "bg-chart-3" },
            { label: "No answer (outbound)", value: noAnswer, color: "stroke-chart-4", dot: "bg-chart-4" },
          ]} />
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-3">
        <Panel title="Top agents" note="By calls in this period">
          <Leaderboard rows={perAgent.filter((a) => a.agentId).slice(0, 6).map((a) => ({
            name: a.name, calls: a.total, sub: `${fmtDuration(a.talk)} talk`,
          }))} />
        </Panel>
        <Panel title="Agents now" note={`${onlineNow} of ${live.length} online`}>
          <ul className="flex flex-col gap-3">
            {live.map((a) => (
              <li key={String(a._id)} className="flex items-center gap-3 text-sm">
                <Avatar name={a.name} size={32} />
                <span className="font-medium">{a.name}</span>
                <span className="ml-auto"><Badge value={isOnline(a) ? "online" : "offline"} /></span>
              </li>
            ))}
            {!live.length && <li className="py-6 text-center text-sm text-faint">No active agents</li>}
          </ul>
        </Panel>
        <Panel title="Recent calls" note="Latest in this period">
          <ul className="flex flex-col gap-3">
            {recent.map((c) => {
              const out = c.direction === "outbound";
              return (
                <li key={c._id} className="flex items-center gap-3 text-sm">
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${c.status === "missed" ? "bg-bad text-bad-fg" : "bg-surface-2 text-muted"}`}>
                    {out ? <ArrowOutIcon className="h-4 w-4" /> : <ArrowInIcon className="h-4 w-4" />}
                  </span>
                  <div className="min-w-0 flex-1 leading-tight">
                    <p className="truncate font-medium">{out ? c.toNumber : c.fromNumber}</p>
                    <p className="truncate text-xs text-muted">{names.get(String(c.agentId)) ?? "Nobody answered"} · {fmtDuration(c.durationSeconds)}</p>
                  </div>
                  <Badge value={c.status} />
                </li>
              );
            })}
            {!recent.length && <li className="py-6 text-center text-sm text-faint">No calls yet</li>}
          </ul>
        </Panel>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Mini label="Outbound calls" value={total.outbound} />
        <Mini label="Inbound calls" value={total.inbound} />
        <Mini label="SMS sent" value={sms.sent} />
        <Mini label="SMS received" value={sms.received} />
      </div>

      <SectionTitle note="Full numbers for every agent">Stats per agent</SectionTitle>
      <Table
        head={["Agent", "Calls", "Out", "In", "Answered", "No answer", "Missed", "Answer rate", "Talk time", "Average", "SMS", "Logs"]}
        rows={perAgent.map((a) => [
          <span key="n" className="font-medium">{a.name}</span>, a.total, a.outbound, a.inbound, a.answered, a.unanswered, a.missed,
          rate(a.answered, a.answered + a.unanswered), fmtDuration(a.talk), fmtDuration(a.average ?? 0), smsBy.get(a.agentId) ?? 0,
          a.agentId ? <Link key="l" className="font-medium text-accent-text hover:underline" href={`/admin/logs${pageLink({ ...f, agent: a.agentId }, 1)}`}>View</Link> : "",
        ])}
      />

      <SectionTitle>{f.group === "day" ? "By day" : "By month"}</SectionTitle>
      <Table
        head={[f.group === "day" ? "Day" : "Month", "Calls", "", "Out", "In", "Answered", "Talk time"]}
        rows={periods.map((p) => [
          p.period, p.total,
          <div key="b" className="h-2 w-40 overflow-hidden rounded-full bg-surface-2"><div className="h-2 rounded-full bg-chart-1" style={{ width: `${(p.total / peak) * 100}%` }} /></div>,
          p.outbound, p.inbound, p.answered, fmtDuration(p.talk),
        ])}
      />
    </>
  );
}
