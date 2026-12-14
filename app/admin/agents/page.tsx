import Flash from "@/components/Flash";
import { Avatar, Badge, Table, Title, button, card, ghost, input } from "@/components/ui";
import { requireRole } from "@/lib/auth";
import { numbers, users } from "@/lib/db";
import { isOnline } from "@/lib/presence";
import type { SP } from "@/lib/filters";
import { createAgent, resetPassword, toggleAgent } from "../actions";

export default async function Agents({ searchParams }: { searchParams: Promise<SP> }) {
  await requireRole("admin");
  const [list, assigned] = await Promise.all([
    users().find({ role: "agent" }).sort({ active: -1, name: 1 }).toArray(),
    numbers().find({ agentId: { $ne: null } }).sort({ number: 1 }).toArray(),
  ]);
  const agents = list.map((a) => ({
    id: String(a._id), name: a.name, email: a.email, active: a.active,
    presence: isOnline(a) ? "online" : "offline",
    numbers: assigned.filter((n) => String(n.agentId) === String(a._id)).map((n) => n.number).join(", "),
  }));
  return (
    <>
      <Title>Agents</Title>
      <Flash sp={await searchParams} />
      <form action={createAgent} className={`${card} mb-4 flex flex-wrap gap-3`}>
        <input name="name" required placeholder="Agent name" className={input} />
        <input name="email" type="email" required placeholder="Email" className={input} />
        <input name="password" type="password" required minLength={8} placeholder="Password (8+)" autoComplete="new-password" className={input} />
        <button className={button}>Create agent</button>
      </form>
      <Table
        head={["Name", "Email", "Numbers", "Status", "New password", "Action"]}
        rows={agents.map((a) => [
          <span key="n" className="flex items-center gap-2.5 font-medium"><Avatar name={a.name} size={28} />{a.name}</span>, a.email, a.numbers || "—",
          <Badge key="s" value={a.active ? a.presence : "disabled"} />,
          <form key="p" action={resetPassword} className="flex gap-2">
            <input type="hidden" name="id" value={a.id} />
            <input name="password" type="password" required minLength={8} autoComplete="new-password" className={input} />
            <button className={ghost}>Change</button>
          </form>,
          <form key="t" action={toggleAgent}>
            <input type="hidden" name="id" value={a.id} />
            <button className={ghost}>{a.active ? "Disable" : "Enable"}</button>
          </form>,
        ])}
      />
    </>
  );
}
