import Link from "next/link";
import { notFound } from "next/navigation";
import Flash from "@/components/Flash";
import Sessions from "@/components/Sessions";
import { Kpi, Mini, Panel } from "@/components/dashboard";
import { CheckCircleIcon, ClockIcon, PhoneIcon, ArrowInIcon } from "@/components/Icons";
import { Avatar, Badge, Table, button, card, ghost, input } from "@/components/ui";
import { requireRole } from "@/lib/auth";
import { activity, calls, messages, numbers, oid, sessions, users } from "@/lib/db";
import { fmtDate, fmtDuration, fmtTime } from "@/lib/format";
import { isOnline } from "@/lib/presence";
import type { SP } from "@/lib/filters";
import { logOutAgentDevice, logOutAgentEverywhere, resetPassword, toggleAgent, updateAgent } from "../../actions";

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex items-center justify-between gap-4 border-b border-line py-2.5 text-sm last:border-0">
    <dt className="text-muted">{label}</dt><dd className="min-w-0 break-all text-right font-medium">{children}</dd>
  </div>
);

export default async function AgentDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  await requireRole("admin");
  const _id = oid((await params).id);
  const agent = _id && (await users().findOne({ _id, role: "agent" }));
  if (!agent || !_id) notFound();
  const [mine, logins, totals, sms, recent, log] = await Promise.all([
    numbers().find({ agentId: _id }).sort({ number: 1 }).toArray(),
    sessions().find({ userId: _id }).sort({ lastSeenAt: -1 }).toArray(),
    calls().aggregate<{ total: number; out: number; inb: number; answered: number; missed: number; talk: number }>([
      { $match: { $or: [{ agentId: _id }, { ringedAgentIds: _id, status: "missed" }] } },
      { $group: {
        _id: null, total: { $sum: 1 },
        out: { $sum: { $cond: [{ $eq: ["$direction", "outbound"] }, 1, 0] } }, inb: { $sum: { $cond: [{ $eq: ["$direction", "inbound"] }, 1, 0] } },
        answered: { $sum: { $cond: [{ $ne: ["$answeredAt", null] }, 1, 0] } }, missed: { $sum: { $cond: [{ $eq: ["$status", "missed"] }, 1, 0] } },
        talk: { $sum: "$durationSeconds" },
      } },
    ]).toArray(),
    messages().aggregate<{ _id: string; n: number }>([{ $match: { agentId: _id } }, { $group: { _id: "$direction", n: { $sum: 1 } } }]).toArray(),
    calls().find({ $or: [{ agentId: _id }, { ringedAgentIds: _id, status: "missed" }] }).sort({ startedAt: -1 }).limit(12).toArray(),
    activity().find({ userId: _id }).sort({ createdAt: -1 }).limit(12).toArray(),
  ]);
  const t = totals[0] ?? { total: 0, out: 0, inb: 0, answered: 0, missed: 0, talk: 0 };
  const online = isOnline(agent);
  const here = `/admin/agents/${_id}`;
  const lastSeen = logins[0]?.lastSeenAt ?? null;
  const icon = "h-5 w-5";
  return (
    <>
      <Link href="/admin/agents" className="text-sm text-muted hover:text-fg">← All agents</Link>
      <div className="mb-5 mt-3 flex flex-wrap items-center gap-4">
        <Avatar name={agent.name} size={64} />
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-bold tracking-tight">{agent.name}</h1>
          <p className="truncate text-sm text-muted">{agent.email}</p>
        </div>
        <div className="flex flex-wrap gap-2"><Badge value={agent.active ? (online ? "online" : "offline") : "disabled"} />
          <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-muted">{logins.length} {logins.length === 1 ? "device" : "devices"} logged in</span></div>
      </div>
      <Flash sp={await searchParams} />

      <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">
        <Kpi label="Calls" value={t.total} icon={<PhoneIcon className={icon} />} hint={`${t.out} outbound · ${t.inb} inbound`} />
        <Kpi label="Answered" value={t.answered} tone="teal" icon={<CheckCircleIcon className={icon} />} hint="Calls that connected" />
        <Kpi label="Talk time" value={fmtDuration(t.talk)} tone="amber" icon={<ClockIcon className={icon} />} hint={`Average ${fmtDuration(t.answered ? t.talk / t.answered : 0)} per call`} />
        <Kpi label="Missed" value={t.missed} tone="rose" icon={<ArrowInIcon className={icon} />} hint="Rang for them, nobody answered" />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Mini label="SMS sent" value={sms.find((s) => s._id === "outbound")?.n ?? 0} /><Mini label="SMS received" value={sms.find((s) => s._id === "inbound")?.n ?? 0} />
        <Mini label="Last seen" value={lastSeen ? `${fmtDate(lastSeen)} ${fmtTime(lastSeen)}` : "Never"} /><Mini label="Member since" value={fmtDate(agent.createdAt)} />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <section className={card}>
          <h2 className="mb-3 font-semibold">Edit details</h2>
          <form action={updateAgent} className="flex flex-col gap-2">
            <input type="hidden" name="id" value={String(_id)} />
            <label className="text-xs text-muted">Name</label>
            <input name="name" required minLength={2} maxLength={60} defaultValue={agent.name} className={input} />
            <label className="mt-1 text-xs text-muted">Email (used to log in)</label>
            <input name="email" type="email" required defaultValue={agent.email} className={input} />
            <button className={`${button} mt-2 self-start`}>Save details</button>
          </form>
          <h3 className="mb-2 mt-6 text-sm font-semibold">New password</h3>
          <form action={resetPassword} className="flex flex-wrap gap-2">
            <input type="hidden" name="id" value={String(_id)} /><input type="hidden" name="back" value={here} />
            <input name="password" type="password" required minLength={8} placeholder="New password (8+)" autoComplete="new-password" className={`${input} min-w-0 flex-1`} />
            <button className={ghost}>Change</button>
          </form>
          <p className="mt-1 text-xs text-muted">Changing the password logs the agent out of every device.</p>
          <h3 className="mb-2 mt-6 text-sm font-semibold">Account</h3>
          <form action={toggleAgent} className="flex flex-wrap items-center gap-3">
            <input type="hidden" name="id" value={String(_id)} /><input type="hidden" name="back" value={here} />
            <button className={ghost}>{agent.active ? "Disable agent" : "Enable agent"}</button>
            <span className="text-xs text-muted">{agent.active ? "Disabling logs them out, removes their Telnyx login and unassigns their numbers." : "Enabling creates a new Telnyx login."}</span>
          </form>
        </section>

        <section className={card}>
          <h2 className="mb-2 font-semibold">Details</h2>
          <dl>
            <Row label="Phone numbers">{mine.length ? <span className="flex flex-wrap justify-end gap-1.5">{mine.map((n) => <span key={n.number} className="rounded-lg bg-surface-2 px-2 py-0.5 tabular-nums">{n.number}</span>)}</span> : <span className="font-normal text-faint">None assigned</span>}</Row>
            <Row label="Telnyx SIP username">{agent.sipUsername ?? <span className="font-normal text-faint">—</span>}</Row>
            <Row label="Telnyx credential">{agent.telnyxCredentialId ?? <span className="font-normal text-faint">—</span>}</Row>
            <Row label="Account">{agent.active ? "Active" : "Disabled"}</Row>
            <Row label="Member since">{fmtDate(agent.createdAt)}</Row>
          </dl>
          <Link href="/admin/numbers" className="mt-3 inline-block text-sm font-medium text-accent-text hover:underline">Assign numbers →</Link>
        </section>

        <section className={`${card} xl:col-span-2`}>
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Where {agent.name.split(" ")[0]} is logged in</h2>
            {logins.length > 0 && (
              <form action={logOutAgentEverywhere}><input type="hidden" name="id" value={String(_id)} /><button className={ghost}>Log out of all devices</button></form>
            )}
          </div>
          <Sessions list={logins} action={logOutAgentDevice} hidden={{ id: String(_id) }} />
          <p className="mt-2 text-xs text-muted">IP is the address the login came from. Behind IIS it shows the real address only if the proxy passes the X-Forwarded-For header.</p>
        </section>
      </div>

      <h2 className="mb-3 mt-8 text-base font-semibold">Recent calls</h2>
      <Table head={["Date", "Time", "Direction", "Number", "Status", "Duration"]} empty="No calls yet"
        rows={recent.map((c) => [fmtDate(c.startedAt), fmtTime(c.startedAt), c.direction, c.direction === "outbound" ? c.toNumber : c.fromNumber, <Badge key="s" value={c.status} />, fmtDuration(c.durationSeconds)])} />
      <h2 className="mb-3 mt-8 text-base font-semibold">Recent activity</h2>
      <Table head={["Date", "Time", "Action", "Detail"]} empty="No activity yet"
        rows={log.map((r) => [fmtDate(r.createdAt), fmtTime(r.createdAt), r.action.replaceAll("_", " "), r.detail])} />
    </>
  );
}
