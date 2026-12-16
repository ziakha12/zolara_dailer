import type { ObjectId } from "mongodb";
import { calls, users } from "./db";
import { isOnline } from "./presence";

/** Calls that make an agent "busy": answered inbound calls and outbound calls that are still going */
const ACTIVE = {
  agentId: { $ne: null }, endedAt: null, status: { $in: ["answered", "dialing", "initiating"] },
  startedAt: { $gt: new Date(0) }, // replaced per call below
};

/** agentId -> the call they are on right now */
export async function busyMap() {
  const rows = await calls().find({ ...ACTIVE, startedAt: { $gt: new Date(Date.now() - 3 * 3600_000) } }) // ignore calls whose hangup event was lost
    .project<{ agentId: ObjectId; direction: string; startedAt: Date; answeredAt: Date | null }>({ agentId: 1, direction: 1, startedAt: 1, answeredAt: 1 }).toArray();
  return new Map(rows.map((r) => [String(r.agentId), { direction: r.direction, since: r.answeredAt ?? r.startedAt }]));
}

/** Agents being rung for a queued call right now, so that the same agent is not offered two calls at once */
export async function reservedAgentIds() {
  const rows = await calls().find({ queuedAt: { $ne: null }, endedAt: null, agentId: null, "ring.0": { $exists: true } }).project<{ ring: { agentId: ObjectId; state: string }[] }>({ ring: 1 }).toArray();
  return new Set(rows.flatMap((r) => r.ring.filter((e) => e.state === "ringing").map((e) => String(e.agentId))));
}

/** Everything the team board shows: who is free, who is on a call, who is offline, and how many callers wait */
export async function teamStatus() {
  const [agents, busy, waiting] = await Promise.all([
    users().find({ role: "agent", active: true }).sort({ name: 1 }).toArray(),
    busyMap(),
    calls().find({ queuedAt: { $ne: null }, endedAt: null, agentId: null }).sort({ queuedAt: 1 }).project<{ queuedAt: Date }>({ queuedAt: 1 }).toArray(),
  ]);
  return {
    agents: agents.map((a) => {
      const call = busy.get(String(a._id));
      const online = isOnline(a);
      return { id: String(a._id), name: a.name, status: !online && !call ? "offline" : call ? "busy" : "free", since: call?.since ?? null, direction: call?.direction ?? null };
    }),
    waiting: waiting.length,
    oldestWaiting: waiting[0]?.queuedAt ?? null,
  };
}
