import Flash from "@/components/Flash";
import { Avatar, Badge, Title, button, card, input } from "@/components/ui";
import { requireRole } from "@/lib/auth";
import { calls, numbers, oid, users } from "@/lib/db";
import { fmtDate, fmtDuration } from "@/lib/format";
import type { SP } from "@/lib/filters";
import { changeMyEmail, changeMyName, changeMyPassword } from "../actions";

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex items-center justify-between gap-4 border-b border-line py-3 text-sm last:border-0">
    <dt className="text-muted">{label}</dt><dd className="min-w-0 text-right font-medium">{children}</dd>
  </div>
);

export default async function Profile({ searchParams }: { searchParams: Promise<SP> }) {
  const user = await requireRole("agent");
  const id = oid(user.id)!;
  const [row, mine, total] = await Promise.all([
    users().findOne({ _id: id }),
    numbers().find({ agentId: id }).sort({ number: 1 }).toArray(),
    calls().aggregate<{ n: number; talk: number }>([{ $match: { agentId: id } }, { $group: { _id: null, n: { $sum: 1 }, talk: { $sum: "$durationSeconds" } } }]).toArray(),
  ]);
  if (!row) return null;
  const online = row.presence === "online";
  return (
    <>
      <Title>My profile</Title>
      <Flash sp={await searchParams} />
      <div className={`${card} mb-4 flex flex-wrap items-center gap-5 p-5`}>
        <Avatar name={row.name} size={72} />
        <div className="min-w-0">
          <p className="truncate text-xl font-bold tracking-tight">{row.name}</p>
          <p className="truncate text-sm text-muted">{row.email}</p>
          <div className="mt-2 flex gap-2"><Badge value={online ? "online" : "offline"} /><span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-semibold capitalize text-accent-text">{row.role}</span></div>
        </div>
        <div className="ml-auto flex gap-6 text-center">
          <div><p className="text-2xl font-bold tabular-nums">{total[0]?.n ?? 0}</p><p className="text-xs text-muted">Calls (all time)</p></div>
          <div><p className="text-2xl font-bold tabular-nums">{fmtDuration(total[0]?.talk ?? 0)}</p><p className="text-xs text-muted">Talk time</p></div>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <section className={card}>
          <h2 className="mb-2 font-semibold">My details</h2>
          <dl>
            <Row label="Name">{row.name}</Row>
            <Row label="Email">{row.email}</Row>
            <Row label="Member since">{fmtDate(row.createdAt)}</Row>
            <Row label="Phone numbers">
              {mine.length ? <span className="flex flex-wrap justify-end gap-1.5">{mine.map((n) => <span key={n.number} className="rounded-lg bg-surface-2 px-2 py-0.5 tabular-nums">{n.number}</span>)}</span> : <span className="text-faint">None assigned yet</span>}
            </Row>
          </dl>
          <p className="mt-3 text-xs text-muted">Incoming calls on any company number ring every online agent who is not on a call. Your assigned number is used as your caller ID and receives its SMS.</p>
        </section>

        <section className={card}>
          <h2 className="mb-3 font-semibold">Change name</h2>
          <form action={changeMyName} className="flex flex-wrap gap-2">
            <input name="name" required minLength={2} maxLength={60} defaultValue={row.name} className={`${input} min-w-0 flex-1`} />
            <button className={button}>Save</button>
          </form>
          <h2 className="mb-3 mt-6 font-semibold">Change email</h2>
          <form action={changeMyEmail} className="flex flex-col gap-2">
            <input name="email" type="email" required placeholder="New email" className={input} />
            <input name="current" type="password" required placeholder="Current password" autoComplete="current-password" className={input} />
            <button className={`${button} self-start`}>Change email</button>
          </form>
        </section>

        {/* <section className={`${card} xl:col-span-2`}>
          <h2 className="mb-3 font-semibold">Change password</h2>
          <form action={changeMyPassword} className="grid gap-2 sm:grid-cols-3">
            <input name="current" type="password" required placeholder="Current password" autoComplete="current-password" className={input} />
            <input name="password" type="password" required minLength={8} placeholder="New password (8+)" autoComplete="new-password" className={input} />
            <input name="confirm" type="password" required minLength={8} placeholder="Repeat new password" autoComplete="new-password" className={input} />
            <button className={`${button} sm:col-span-3 sm:justify-self-start`}>Change password</button>
          </form>
          <p className="mt-2 text-xs text-muted">Other devices that are logged in with the old password will be logged out.</p>
        </section> */}
      </div>
    </>
  );
}
