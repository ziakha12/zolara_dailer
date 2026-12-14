import Flash from "@/components/Flash";
import { Table, Title, button, ghost, input } from "@/components/ui";
import { requireRole } from "@/lib/auth";
import { numbers as numbersDb, users } from "@/lib/db";
import type { SP } from "@/lib/filters";
import { assignNumber, connectAllNumbers, syncNumbers } from "../actions";

export default async function Numbers({ searchParams }: { searchParams: Promise<SP> }) {
  await requireRole("admin");
  const numbers = (await numbersDb().find().sort({ number: 1 }).toArray()).map((n) => ({
    id: String(n._id), number: n.number, status: n.status, agentId: n.agentId ? String(n.agentId) : "",
  }));
  const agents = (await users().find({ role: "agent", active: true }).sort({ name: 1 }).toArray()).map((a) => ({ id: String(a._id), name: a.name }));
  return (
    <>
      <Title note="Every incoming call rings all online agents who are not on a call. The assigned agent is used as the caller ID for outgoing calls and receives that number's SMS.">Telnyx Numbers</Title>
      <Flash sp={await searchParams} />
      <div className="mb-4 flex flex-wrap gap-3">
        <form action={syncNumbers}><button className={button}>1. Sync numbers from Telnyx</button></form>
        <form action={connectAllNumbers}><button className={button}>2. Connect all numbers to this dialer</button></form>
      </div>
      <Table
        head={["Number", "Telnyx status", "Assign to agent"]}
        empty="No numbers yet. Click sync."
        rows={numbers.map((n) => [
          n.number, n.status,
          <form key="f" action={assignNumber} className="flex gap-2">
            <input type="hidden" name="id" value={n.id} />
            <select name="agent" defaultValue={n.agentId} key={n.agentId || "none"} className={input}>
              <option value="">— Unassigned —</option>
              {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            <button className={ghost}>Save</button>
          </form>,
        ])}
      />
    </>
  );
}
