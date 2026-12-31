import type { ObjectId } from "mongodb";
import { calls, users } from "./db";
import { isOnline } from "./presence";

/** agentId -> the call they are on right now */
export async function busyMap() {
  const recent = (ms: number) => new Date(Date.now() - ms);
  // ignore calls whose hangup event was lost: an answered call counts for 3 h, one that is only dialing for 2 min
  const rows = await calls().find({
    agentId: { $ne: null }, endedAt: null,
    // a call handed to an outside number is no longer the agent's call
    $nor: [{ "transfer.state": "done", "transfer.toNumber": { $ne: null } }],
    $or: [{ status: "answered", startedAt: { $gt: recent(3 * 3600_000) } }, { status: { $in: ["dialing", "initiating"] }, startedAt: { $gt: recent(120_000) } }],
  }).project<{ agentId: ObjectId; direction: string; startedAt: Date; answeredAt: Date | null }>({ agentId: 1, direction: 1, startedAt: 1, answeredAt: 1 }).toArray();
  const map = new Map<string, { direction: string; since: Date; lines: number }>();
  for (const r of rows) {
    const id = String(r.agentId);
    const since = r.answeredAt ?? r.startedAt;
    const old = map.get(id);
    // lines = how many calls the agent is on right now (call waiting allows 2)
    map.set(id, { direction: r.direction, since: old && old.since < since ? old.since : since, lines: (old?.lines ?? 0) + 1 });
  }
  return map;
}

/** Call waiting: an agent who is already on one call may be offered a second one. CALL_WAITING=0 turns it off. */
export const callWaitingOn = () => process.env.CALL_WAITING !== "0";
export const MAX_LINES = 2;

/** Agents being rung for a queued call right now, so that the same agent is not offered two calls at once */
export async function reservedAgentIds() {
  const rows = await calls().find({ queuedAt: { $ne: null }, endedAt: null, agentId: null, "ring.0": { $exists: true } }).project<{ ring: { agentId: ObjectId; state: string }[] }>({ ring: 1 }).toArray();
  const ringing = new Set(rows.flatMap((r) => r.ring.filter((e) => e.state === "ringing").map((e) => String(e.agentId))));
  // a colleague who is being offered a transferred call right now is not offered another one
  const xfers = await calls().find({ "transfer.state": "ringing", endedAt: null }).project<{ transfer: { toAgentId: ObjectId } }>({ "transfer.toAgentId": 1 }).toArray();
  for (const x of xfers) if (x.transfer.toAgentId) ringing.add(String(x.transfer.toAgentId));
  return ringing;
}

/** Everything the team board shows: who is free, who is on a call, who is offline, and how many callers wait */
export async function teamStatus() {
  const [agents, busy, waiting] = await Promise.all([
    users().find({ role: "agent", active: true }).sort({ name: 1 }).toArray(),
    busyMap(),
    calls().find({ queuedAt: { $ne: null }, endedAt: null, agentId: null }).sort({ queuedAt: 1 }).project<{ queuedAt: Date; fromNumber: string }>({ queuedAt: 1, fromNumber: 1 }).toArray(),
  ]);
  return {
    agents: agents.map((a) => {
      const call = busy.get(String(a._id));
      const online = isOnline(a);
      return { id: String(a._id), name: a.name, status: !online && !call ? "offline" : call ? "busy" : "free", since: call?.since ?? null, direction: call?.direction ?? null };
    }),
    waiting: waiting.length,
    oldestWaiting: waiting[0]?.queuedAt ?? null,
    // who is waiting, oldest first: position 1 gets the next free agent
    queue: waiting.map((w, i) => ({ position: i + 1, from: w.fromNumber, since: w.queuedAt })),
  };
}
