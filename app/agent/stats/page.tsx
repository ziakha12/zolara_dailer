import { ArrowInIcon, CheckCircleIcon, ClockIcon, PhoneIcon } from "@/components/Icons";
import { BarChart, Donut, Kpi, Mini, Panel } from "@/components/dashboard";
import { Badge, FilterBar, Table, Title } from "@/components/ui";
import DispositionStats from "@/components/DispositionStats";
import Flash from "@/components/Flash";
import { dispositionBreakdown } from "@/lib/dispositions";
import Sessions from "@/components/Sessions";
import { requireRole } from "@/lib/auth";
import { logOutMyDevice } from "../actions";
import { calls, messages, oid, sessions } from "@/lib/db";
import { parseFilters, type SP } from "@/lib/filters";
import { match } from "@/lib/query";
import { fmtDate, fmtDuration, fmtTime, TZ } from "@/lib/format";

const count = (cond: object) => ({ $sum: { $cond: [cond, 1, 0] } });
const answered = { $ne: ["$answeredAt", null] };

export default async function MyStats({ searchParams }: { searchParams: Promise<SP> }) {
  const user = await requireRole("agent");
  const me = oid(user.id)!;
  const sp = await searchParams;
  const f = { ...parseFilters(sp), agent: "" }; // an agent only ever sees their own numbers
  // my calls, plus inbound calls that rang for me but nobody answered
  const filter = { $and: [match(f, "startedAt"), { $or: [{ agentId: me }, { ringedAgentIds: me, status: "missed" }] }] };
  const format = f.group === "day" ? "%Y-%m-%d" : "%Y-%m";
  const metrics = {
    total: { $sum: 1 }, outbound: count({ $eq: ["$direction", "outbound"] }), inbound: count({ $eq: ["$direction", "inbound"] }),
    answered: count(answered), unanswered: count({ $and: [{ $eq: ["$answeredAt", null] }, { $ne: ["$endedAt", null] }] }),
    missed: count({ $eq: ["$status", "missed"] }), talk: { $sum: "$durationSeconds" }, average: { $avg: { $cond: [answered, "$durationSeconds", null] } },
  };
  type M = { total: number; outbound: number; inbound: number; answered: number; unanswered: number; missed: number; talk: number; average: number | null };
  const group = (by: unknown) => calls().aggregate<M & { _id: unknown }>([{ $match: filter }, { $group: { _id: by, ...metrics } }]).toArray();
  const [totals, byPeriod, sms, recent, logins, outcomes] = await Promise.all([
    group(null), group({ $dateToString: { format, date: "$startedAt", timezone: TZ } }),
    messages().aggregate<{ _id: string; n: number }>([{ $match: { $and: [match({ ...f, direction: "" }, "createdAt"), { agentId: me }] } }, { $group: { _id: "$direction", n: { $sum: 1 } } }]).toArray(),
    calls().find(filter).sort({ startedAt: -1 }).limit(10).toArray(),
    sessions().find({ userId: me }).sort({ lastSeenAt: -1 }).toArray(),
    dispositionBreakdown(filter),
  ]);
  const t: M = totals[0] ?? { total: 0, outbound: 0, inbound: 0, answered: 0, unanswered: 0, missed: 0, talk: 0, average: 0 };
  const periods = byPeriod.map((p) => ({ ...p, period: String(p._id) })).sort((a, b) => a.period.localeCompare(b.period));
  const bars = periods.slice(-40).map((p) => ({ label: p.period, a: p.outbound, b: p.inbound }));
  const smsSent = sms.find((s) => s._id === "outbound")?.n ?? 0, smsGot = sms.find((s) => s._id === "inbound")?.n ?? 0;
  const noAnswer = Math.max(0, t.unanswered - t.missed);
  const rate = t.answered + t.unanswered ? `${Math.round((t.answered / (t.answered + t.unanswered)) * 100)}%` : "—";
  const icon = "h-5 w-5";
  return (
    <>
      <Title note={`Only your own calls and messages. Days and months are based on ${TZ}`}>My stats</Title>
      <Flash sp={sp} />
      <FilterBar f={f} show={["direction", "group"]} />
      <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">
        <Kpi label="My calls" value={t.total} icon={<PhoneIcon className={icon} />} hint={`${t.outbound} outbound · ${t.inbound} inbound`} />
        <Kpi label="Answer rate" value={rate} tone="teal" icon={<CheckCircleIcon className={icon} />} hint={`${t.answered} answered · ${t.unanswered} not answered`} />
        <Kpi label="Talk time" value={fmtDuration(t.talk)} tone="amber" icon={<ClockIcon className={icon} />} hint={`Average ${fmtDuration(t.average ?? 0)} per call`} />
        <Kpi label="Missed calls" value={t.missed} tone="rose" icon={<ArrowInIcon className={icon} />} hint="Rang for you, nobody answered" />
      </div>
      <div className="mt-4 grid gap-4 2xl:grid-cols-3">
        <Panel title="Calls over time" note={f.group === "day" ? "Per day" : "Per month"} className="2xl:col-span-2">
          <BarChart data={bars} aName="Outbound" bName="Inbound" />
        </Panel>
        <Panel title="Call outcomes">
          <Donut caption="answered" center={rate} slices={[
            { label: "Answered", value: t.answered, color: "stroke-chart-1", dot: "bg-chart-1" },
            { label: "Missed (inbound)", value: t.missed, color: "stroke-chart-3", dot: "bg-chart-3" },
            { label: "No answer (outbound)", value: noAnswer, color: "stroke-chart-4", dot: "bg-chart-4" },
          ]} />
        </Panel>
      </div>
      <div className="mt-4">
        <Panel title="My call outcomes" note="What I chose after my calls"><DispositionStats rows={outcomes.rows} without={outcomes.without} /></Panel>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Mini label="Outbound calls" value={t.outbound} /><Mini label="Inbound calls" value={t.inbound} />
        <Mini label="SMS sent" value={smsSent} /><Mini label="SMS received" value={smsGot} />
      </div>
      <section className="mt-8 rounded-2xl border border-line bg-surface p-4 shadow-card">
        <h2 className="font-semibold">Where you are logged in</h2>
        <p className="mb-1 text-xs text-muted">If you see a device you do not know, log it out and change your password on the Profile page.</p>
        <Sessions list={logins} currentSid={user.sessionId} action={logOutMyDevice} />
      </section>
      <h2 className="mb-3 mt-8 text-base font-semibold">Latest calls in this period</h2>
      <Table head={["Date", "Time", "Direction", "Number", "Status", "Duration"]}
        rows={recent.map((c) => [fmtDate(c.startedAt), fmtTime(c.startedAt), c.direction, c.direction === "outbound" ? c.toNumber : c.fromNumber, <Badge key="s" value={c.status} />, fmtDuration(c.durationSeconds)])} />
    </>
  );
}
